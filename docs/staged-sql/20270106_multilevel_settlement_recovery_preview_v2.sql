-- Recover missing funding and open sealed rounds in order. No historical monetary rows are changed.
-- Rollback: keep funded rounds, credits, approvals and opened windows. Pause new funding if reverting
-- the worker; do not restore the old window/expiry routines while a recovered round is open.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF to_regclass('veinvite_multilevel_staging.late_pool_approvals_v2') IS NOT NULL
 THEN RAISE EXCEPTION 'SETTLEMENT_RECOVERY_ALREADY_INSTALLED'; END IF;
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
 IF to_regclass('veinvite_multilevel_staging.payout_attempts_v2') IS NULL
 OR to_regclass('veinvite_multilevel_staging.current_payout_v2') IS NULL
 OR to_regclass('veinvite_multilevel_staging.pool_checks_v2') IS NULL
 OR to_regclass('veinvite_multilevel_staging.funded_v2') IS NULL
 OR to_regclass('veinvite_multilevel_staging.credit_v2') IS NULL
 OR to_regprocedure('veinvite_multilevel_staging.owed_v2(text)') IS NULL
 OR to_regprocedure('public.multilevel_preview_payout_retry_v2(text,text,uuid,text,text,text,text,text,bigint)') IS NULL
 THEN RAISE EXCEPTION 'SETTLEMENT_RECOVERY_SCHEMA_DRIFT'; END IF;
END $guard$;

-- Record whether the lease covers a completed window. A scan started before rollover
-- must never publish its now-incomplete range as recovery evidence.
ALTER TABLE veinvite_multilevel_staging.pool_checks_v2 ADD COLUMN recovery_scan boolean NOT NULL DEFAULT false;
CREATE TABLE veinvite_multilevel_staging.late_pool_approvals_v2(
 network text NOT NULL, round_id bigint NOT NULL,
 reference text NOT NULL CHECK(reference ~ '^0x[0-9a-f]{64}:[0-9]{1,5}$'),
 allocation_cap numeric(78,0) NOT NULL CHECK(allocation_cap>0),
 approved timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(network,round_id), UNIQUE(network,reference),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.pool_windows_v2
);
ALTER TABLE veinvite_multilevel_staging.late_pool_approvals_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.late_pool_approvals_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON veinvite_multilevel_staging.late_pool_approvals_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.forbid_money_history_mutation_v1();

-- Operator-only selection, not funding. The worker must still verify the allocation and canonical receipt.
CREATE FUNCTION veinvite_multilevel_staging.approve_late_pool_v2(net text,r bigint,ref text,cap numeric)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||net,0));
 IF NOT veinvite_multilevel_staging.enabled_v2(net)
 OR NOT EXISTS(SELECT FROM veinvite_multilevel_staging.pool_windows_v2 w
   JOIN veinvite_multilevel_staging.pool_windows_v2 n ON n.network=w.network AND n.round_id=w.round_id+1
   WHERE w.network=net AND w.round_id=r AND n.opens<=statement_timestamp())
 OR EXISTS(SELECT FROM veinvite_multilevel_staging.fresh_v2 WHERE network=net AND (round_id=r OR reference=net||':'||ref))
 THEN RAISE EXCEPTION 'INVALID_LATE_POOL_APPROVAL'; END IF;
 INSERT INTO veinvite_multilevel_staging.late_pool_approvals_v2(network,round_id,reference,allocation_cap)
 VALUES(net,r,ref,cap);
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.approve_late_pool_v2(text,bigint,text,numeric)
 FROM PUBLIC,anon,authenticated,service_role;

-- Open preceding sealed rounds in earning order, including those whose usual receiving round elapsed.
-- The existing grouping writer applies its original accounting exactly once per wallet round.
CREATE FUNCTION veinvite_multilevel_staging.open_sealed_wallets_v2(net text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE w record; start_at timestamptz; end_at timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||net,0));
 FOR w IN
  SELECT p.round_id-1 AS round_id,p.opens,p.closes
  FROM veinvite_multilevel_staging.pool_windows_v2 p
  JOIN veinvite_multilevel_staging.round_books b ON b.network=p.network AND b.round_id=p.round_id-1
    AND b.policy_version='multilevel-v1' AND b.lifecycle='SEALED'
  WHERE p.network=net AND p.opens<=statement_timestamp()
    AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2 c
      WHERE c.network=net AND c.round_id=p.round_id-1)
  ORDER BY p.round_id
 LOOP
  start_at:=w.opens; end_at:=w.closes;
  -- The existing settlement monitor considers a wait beyond three hours late.
  IF statement_timestamp()>w.opens+interval '3 hours' OR w.closes<=statement_timestamp() THEN
   start_at:=clock_timestamp(); end_at:=start_at+interval '7 days';
  END IF;
  PERFORM veinvite_multilevel_staging.open_wallet_round_v2(net,w.round_id,start_at,end_at);
 END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.open_sealed_wallets_v2(text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION pg_temp.settlement_swap(body text,old_text text,new_text text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 body:=replace(body,chr(13),''); old_text:=replace(old_text,chr(13),''); new_text:=replace(new_text,chr(13),'');
 IF length(body)-length(replace(body,old_text,''))<>length(old_text)
 THEN RAISE EXCEPTION 'SETTLEMENT_RECOVERY_SOURCE_DRIFT %',left(old_text,80); END IF;
 RETURN replace(body,old_text,new_text);
END;
$$;
DO $edit$
DECLARE body text;
BEGIN
 body:=pg_get_functiondef('veinvite_multilevel_staging.open_wallet_round_v2(text,bigint,timestamptz,timestamptz)'::regprocedure);
 EXECUTE pg_temp.settlement_swap(body,'AND (round_id>=r OR closes>start_at)','AND round_id>=r');

 body:=pg_get_functiondef('veinvite_multilevel_staging.fund_v2(text,bigint)'::regprocedure);
 EXECUTE pg_temp.settlement_swap(body,'AND opens<=statement_timestamp() AND closes>statement_timestamp() FOR UPDATE;',
 $new$AND opens<=statement_timestamp() AND (closes>statement_timestamp() OR EXISTS(
   SELECT FROM veinvite_multilevel_staging.pool_windows_v2 n WHERE n.network=net AND n.round_id=r+1
     AND n.opens<=statement_timestamp())) FOR UPDATE;$new$);

 body:=pg_get_functiondef('public.multilevel_preview_tick_v2(text)'::regprocedure);
 body:=pg_temp.settlement_swap(body,' released:=veinvite_multilevel_staging.expire_due_wallet_claims_v2(p_network);',
 $new$ released:=veinvite_multilevel_staging.expire_due_wallet_claims_v2(p_network);
 PERFORM veinvite_multilevel_staging.open_sealed_wallets_v2(p_network);$new$);
 EXECUTE pg_temp.settlement_swap(body,' PERFORM veinvite_multilevel_staging.open_wallet_round_v2(p_network,w.round_id-1,w.opens,w.closes);',
 $new$ IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2 WHERE network=p_network AND round_id=w.round_id-1)
 THEN RAISE EXCEPTION 'WALLET_ROUND_NOT_OPEN'; END IF;$new$);

 body:=pg_get_functiondef('public.multilevel_preview_take_pool_v2(text)'::regprocedure);
 body:=pg_temp.settlement_swap(body,' SELECT * INTO w FROM veinvite_multilevel_staging.unique_pool_window_v2(p_network,statement_timestamp());',
 $new$ SELECT p.* INTO w FROM veinvite_multilevel_staging.pool_windows_v2 p
 WHERE p.network=p_network AND p.opens<=statement_timestamp()
 AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.funded_v2 f WHERE (f.network,f.round_id)=(p.network,p.round_id))
 AND EXISTS(SELECT FROM veinvite_multilevel_staging.pool_windows_v2 n
   WHERE n.network=p.network AND n.round_id=p.round_id+1 AND n.opens=p.closes AND n.opens<=statement_timestamp())
 ORDER BY p.round_id LIMIT 1;
 IF NOT FOUND THEN
  SELECT * INTO w FROM veinvite_multilevel_staging.unique_pool_window_v2(p_network,statement_timestamp());
 END IF;$new$);
 body:=pg_temp.settlement_swap(body,'IF NOT FOUND OR w.closes<=t THEN','IF NOT FOUND THEN');
 body:=pg_temp.settlement_swap(body,'INSERT INTO veinvite_multilevel_staging.pool_checks_v2 AS q(network,round_id,lease,lease_until)',
 'INSERT INTO veinvite_multilevel_staging.pool_checks_v2 AS q(network,round_id,lease,lease_until,recovery_scan)');
 body:=pg_temp.settlement_swap(body,$old$VALUES(p_network,w.round_id,ticket,t+interval '55 seconds')$old$,
 $new$VALUES(p_network,w.round_id,ticket,t+interval '55 seconds',EXISTS(SELECT FROM veinvite_multilevel_staging.pool_windows_v2 n
  WHERE n.network=p_network AND n.round_id=w.round_id+1 AND n.opens=w.closes AND n.opens<=t))$new$);
 body:=pg_temp.settlement_swap(body,'lease_until=excluded.lease_until',
 'lease_until=excluded.lease_until,recovery_scan=excluded.recovery_scan');
 EXECUTE pg_temp.settlement_swap(body,$old$'opens',w.opens,'closes',w.closes)$old$,
 $new$'opens',w.opens,'closes',w.closes,'recovery',EXISTS(SELECT FROM veinvite_multilevel_staging.pool_windows_v2 n
  WHERE n.network=p_network AND n.round_id=w.round_id+1 AND n.opens<=t),
  'approvedReference',(SELECT a.reference FROM veinvite_multilevel_staging.late_pool_approvals_v2 a
   WHERE a.network=p_network AND a.round_id=w.round_id))$new$);

 body:=pg_get_functiondef('public.multilevel_preview_finish_pool_v2(text,bigint,uuid,text,timestamptz,text,text,text)'::regprocedure);
 body:=pg_temp.settlement_swap(body,'saved numeric; hoped numeric;',
 'saved numeric; hoped numeric; recovery boolean; approval record;');
 body:=pg_temp.settlement_swap(body,'WHERE network=p_network AND round_id=p_round AND opens<=t AND closes>t FOR UPDATE;',
 'WHERE network=p_network AND round_id=p_round AND opens<=t FOR UPDATE;');
 body:=pg_temp.settlement_swap(body,$old$ IF NOT FOUND THEN RETURN jsonb_build_object('phase','STALE'); END IF;$old$,
 $new$ IF NOT FOUND THEN RETURN jsonb_build_object('phase','STALE'); END IF;
 recovery:=EXISTS(SELECT FROM veinvite_multilevel_staging.pool_windows_v2 n
   WHERE n.network=p_network AND n.round_id=p_round+1 AND n.opens=w.closes AND n.opens<=t);
 IF (w.closes<=t AND NOT recovery) OR q.recovery_scan IS DISTINCT FROM recovery
 THEN RETURN jsonb_build_object('phase','STALE'); END IF;
 SELECT * INTO approval FROM veinvite_multilevel_staging.late_pool_approvals_v2
 WHERE network=p_network AND round_id=p_round;$new$);
 body:=pg_temp.settlement_swap(body,'p_at<w.opens OR p_at>=w.closes OR p_at>t',
 'p_at<w.opens OR (p_at>=w.closes AND NOT (recovery AND approval.reference IS NOT NULL)) OR p_at>t');
 body:=pg_temp.settlement_swap(body,'     saved:=veinvite_multilevel_staging.saved_part_v2',
 $new$     IF EXISTS(SELECT FROM veinvite_multilevel_staging.late_pool_approvals_v2 a
       WHERE a.network=p_network AND a.reference=p_reference AND a.round_id<>p_round)
       OR (approval.reference IS NOT NULL AND (approval.reference<>p_reference OR p_amount::numeric>approval.allocation_cap))
     THEN RAISE EXCEPTION 'LATE_POOL_APPROVAL_MISMATCH'; END IF;
     PERFORM veinvite_multilevel_staging.expire_due_wallet_claims_v2(p_network);
     PERFORM veinvite_multilevel_staging.open_sealed_wallets_v2(p_network);
     IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2 WHERE network=p_network AND round_id=p_round-1)
     THEN RAISE EXCEPTION 'WALLET_ROUND_NOT_OPEN'; END IF;
     saved:=veinvite_multilevel_staging.saved_part_v2$new$);
 body:=pg_temp.settlement_swap(body,$old$     tick:=public.multilevel_preview_tick_v2(p_network);$old$,
 $new$     tick:=jsonb_build_object('funding',veinvite_multilevel_staging.fund_v2(p_network,p_round),'round',p_round-1);$new$);
 -- Preserve the additional live solvency predicate.
 body:=pg_temp.settlement_swap(body,'OR clock_timestamp()>=w.closes',
 'OR p_balance::numeric<veinvite_multilevel_staging.owed_v2(p_network) OR (NOT recovery AND clock_timestamp()>=w.closes)');
 EXECUTE body;

 body:=pg_get_functiondef('public.multilevel_preview_health_v2(text)'::regprocedure);
 EXECUTE pg_temp.settlement_swap(body,'AND round_id=w.round_id-1 AND opens=w.opens AND closes=w.closes)',
 'AND round_id=w.round_id-1)');
END $edit$;
-- Estimated wall time is not a closing observation. A later registered start must reach the deadline.
CREATE FUNCTION veinvite_multilevel_staging.claim_window_ended_v2(net text,r bigint,deadline timestamptz,at_time timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT deadline<=at_time AND EXISTS(SELECT FROM veinvite_multilevel_staging.pool_windows_v2 p
  WHERE p.network=net AND p.round_id>r+1 AND p.opens>=deadline AND p.opens<=at_time);
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.claim_window_ended_v2(text,bigint,timestamptz,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;
DO $expiry$
DECLARE body text;
BEGIN
 body:=pg_get_functiondef('veinvite_multilevel_staging.close_wallet_round_v2(text,bigint)'::regprocedure);
 EXECUTE pg_temp.settlement_swap(body,'b.closes<=statement_timestamp()',
 'veinvite_multilevel_staging.claim_window_ended_v2(net,r,b.closes,statement_timestamp())');
 body:=pg_get_functiondef('veinvite_multilevel_staging.expire_due_wallet_claims_v2(text)'::regprocedure);
 EXECUTE pg_temp.settlement_swap(body,'b.closes<=statement_timestamp()',
 'veinvite_multilevel_staging.claim_window_ended_v2(net,b.round_id,b.closes,statement_timestamp())');
 body:=pg_get_functiondef('public.multilevel_preview_health_v2(text)'::regprocedure);
 EXECUTE pg_temp.settlement_swap(body,'b.closes<=t',
 'veinvite_multilevel_staging.claim_window_ended_v2(p_network,b.round_id,b.closes,t)');
 body:=pg_get_functiondef('public.multilevel_preview_request_wallet_v2(text,bigint,text)'::regprocedure);
 body:=pg_temp.settlement_swap(body,' SELECT w.*,b.opens,b.closes INTO c',
 $new$ PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||p_network,0));
 received:=clock_timestamp();
 SELECT w.*,b.opens,b.closes INTO c$new$);
 EXECUTE pg_temp.settlement_swap(body,'received>=c.closes',
 'veinvite_multilevel_staging.claim_window_ended_v2(p_network,p_round_id,c.closes,received)');
 body:=pg_get_functiondef('public.multilevel_preview_list_wallet_v2(text,text)'::regprocedure);
 body:=pg_temp.settlement_swap(body,'WHERE c.closes>statement_timestamp() OR',
 'WHERE NOT veinvite_multilevel_staging.claim_window_ended_v2(p_network,c.round_id,c.closes,statement_timestamp()) OR');
 EXECUTE pg_temp.settlement_swap(body,$old$'closes',c.closes,'base',c.base::text,$old$,
 $new$'closes',c.closes,'base',c.base::text,
  'awaitingBoundary',c.closes<=statement_timestamp() AND NOT veinvite_multilevel_staging.claim_window_ended_v2(p_network,c.round_id,c.closes,statement_timestamp()),
  'lateWindow',EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2 b JOIN veinvite_multilevel_staging.pool_windows_v2 p
   ON p.network=b.network AND p.round_id=b.round_id+1 WHERE b.network=p_network AND b.round_id=c.round_id AND b.opens<>p.opens),$new$);
 body:=pg_get_functiondef('public.multilevel_preview_notice_v2(text,text)'::regprocedure);
 body:=pg_temp.settlement_swap(body,'b.closes>statement_timestamp()',
 'NOT veinvite_multilevel_staging.claim_window_ended_v2(p_network,b.round_id,b.closes,statement_timestamp())');
 EXECUTE pg_temp.settlement_swap(body,$old$'closes',b.closes,'base',c.base::text,$old$,
 $new$'closes',b.closes,'base',c.base::text,
  'awaitingBoundary',b.closes<=statement_timestamp(),
  'lateWindow',EXISTS(SELECT FROM veinvite_multilevel_staging.pool_windows_v2 p
   WHERE p.network=b.network AND p.round_id=b.round_id+1 AND p.opens<>b.opens),$new$);
 body:=pg_get_functiondef('public.multilevel_preview_window_v2(text,bigint,timestamptz,timestamptz)'::regprocedure);
 EXECUTE pg_temp.settlement_swap(body,$old$p_closes>known.closes+interval '20 seconds'$old$,'p_closes>known.closes');
END $expiry$;
-- Share the exact current lease and payout history reader with immediate BASE delivery.
-- Clone the reviewed body during migration, refusing a drifted payout recovery reader.
DO $target$
DECLARE body text;
BEGIN
 SELECT replace(prosrc,chr(13),'') INTO STRICT body FROM pg_proc
 WHERE oid='public.multilevel_preview_take_transfer_v2(text,text)'::regprocedure;
 IF position('current_payout_v2' IN body)=0 OR position('payout_halts_v2' IN body)=0
 OR position('priorAttempts' IN body)=0 OR position('recovery' IN body)=0
 THEN RAISE EXCEPTION 'SETTLEMENT_RECOVERY_PAYOUT_SOURCE_DRIFT'; END IF;
 body:=pg_temp.settlement_swap(body,'WHERE w.network=p_network AND w.lane=p_lane AND w.due<=t',
 $new$WHERE w.network=p_network AND w.lane=p_lane AND w.due<=t
 AND p_round>=133 AND w.id=(SELECT id FROM veinvite_multilevel_staging.transfers_v2
   WHERE network=p_network AND round_id=p_round AND wallet=p_wallet AND leg='BASE')$new$);
 EXECUTE 'CREATE FUNCTION public.multilevel_preview_take_claim_transfer_v2(p_network text,p_lane text,p_round bigint,p_wallet text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $target_body$'
 ||body||'$target_body$';
END $target$;
REVOKE ALL ON FUNCTION public.multilevel_preview_take_claim_transfer_v2(text,text,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_take_claim_transfer_v2(text,text,bigint,text) TO service_role;
-- Connected-author observations: only complete, independent negative scans after the latest
-- unresolved candidate may resolve an offer. Preserve the original binding and hold rules.
DO $share$
DECLARE body text;
BEGIN
 body:=pg_get_functiondef('public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)'::regprocedure);
 body:=pg_temp.settlement_swap(body,$old$kind IN ('CANDIDATE','PUBLIC') OR binding<>p_binding OR kind<>p_kind$old$,
 $new$kind='PUBLIC' OR binding<>p_binding OR (kind<>p_kind AND NOT (p_kind='ABSENT' AND kind='CANDIDATE'))$new$);
 body:=pg_temp.settlement_swap(body,$old$   IF p_kind='UNLINKED' THEN$old$,
 $new$   IF p_kind='ABSENT' AND EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2
      WHERE token=o.token AND kind='CANDIDATE' AND observed>=o.checked) THEN RETURN 'RETRY'; END IF;
   IF p_kind='UNLINKED' THEN$new$);
 body:=pg_temp.settlement_swap(body,'WHERE token=o.token AND kind=p_kind AND binding=p_binding AND scan_id<>p_scan;',
 $new$WHERE token=o.token AND kind=p_kind AND binding=p_binding AND scan_id<>p_scan
     AND observed>coalesce((SELECT max(observed) FROM veinvite_multilevel_staging.x_evidence_v2
       WHERE token=o.token AND kind='CANDIDATE'),'-infinity'::timestamptz);$new$);
 EXECUTE pg_temp.settlement_swap(body,$old$   IF o.state<>'OFFERED' OR EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2
     WHERE token=o.token AND kind='CANDIDATE') THEN RETURN 'RETRY'; END IF;$old$,
 $new$   IF o.state<>'OFFERED' THEN RETURN 'RETRY'; END IF;$new$);
END $share$;
DROP FUNCTION pg_temp.settlement_swap(text,text,text);
COMMIT;
