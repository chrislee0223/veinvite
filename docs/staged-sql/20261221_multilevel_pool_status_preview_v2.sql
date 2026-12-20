-- Apply after the grouped X evidence and funding ledger migrations. Preview only.
BEGIN;
DO $guard$ BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END; $guard$;

-- Operational checkpoints are separate from the immutable fresh/credit/funded ledgers.
CREATE TABLE veinvite_multilevel_staging.pool_checks_v2(
 network text NOT NULL, round_id bigint NOT NULL,
 PRIMARY KEY(network,round_id),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.pool_windows_v2,
 lease uuid, lease_until timestamptz, checked timestamptz,
 phase text NOT NULL DEFAULT 'CHECKING', first_transfer timestamptz,
 last_notice text, level integer NOT NULL DEFAULT 0 CHECK(level IN (0,5,10)),
 CHECK(phase IN ('CHECKING','ALLOCATION_PENDING','TRANSFER_REQUIRED','CONFIRMING','SETTLING','READY','REVIEW','READ_FAILED'))
);
ALTER TABLE veinvite_multilevel_staging.pool_checks_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.pool_checks_v2 FROM PUBLIC,anon,authenticated,service_role;

-- Zero is meaningful only when the sealed funding record and displayed total agree.
CREATE FUNCTION veinvite_multilevel_staging.pool_status_v2(net text,r bigint)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN f.network IS NOT NULL AND f.fresh+f.expired+f.prior=w.pool
                  AND b.participant_pool_wei=w.pool THEN 'READY'
             WHEN q.phase='REVIEW' OR q.level>=5 OR (q.first_transfer IS NOT NULL AND
               statement_timestamp()>=q.first_transfer+interval '5 minutes') THEN 'DELAYED'
             WHEN q.phase='READ_FAILED' OR (q.checked IS NOT NULL AND statement_timestamp()>=q.checked+interval '2 minutes') THEN 'RETRY'
             WHEN statement_timestamp()>=w.opens+interval '5 minutes' THEN 'DELAYED'
             ELSE 'CHECKING' END
 FROM veinvite_multilevel_staging.pool_windows_v2 w
 LEFT JOIN veinvite_multilevel_staging.pool_checks_v2 q USING(network,round_id)
 LEFT JOIN veinvite_multilevel_staging.funded_v2 f USING(network,round_id)
 LEFT JOIN veinvite_multilevel_staging.round_books b
   ON b.network=w.network AND b.round_id=w.round_id AND b.policy_version='multilevel-v1'
 WHERE w.network=net AND w.round_id=r AND veinvite_multilevel_staging.enabled_v2(net);
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.pool_status_v2(text,bigint) FROM PUBLIC,anon,authenticated,service_role;

-- A lease lasts longer than a bounded read pass. Only the active owner may complete.
CREATE FUNCTION public.multilevel_preview_take_pool_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t timestamptz:=clock_timestamp(); w record; ticket uuid:=gen_random_uuid();
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 SELECT * INTO STRICT w FROM veinvite_multilevel_staging.pool_windows_v2
 WHERE network=p_network AND opens<=t AND closes>t;
 IF veinvite_multilevel_staging.pool_status_v2(p_network,w.round_id)='READY'
 THEN RETURN jsonb_build_object('phase','READY','round',w.round_id,'closes',w.closes); END IF;
 INSERT INTO veinvite_multilevel_staging.pool_checks_v2 AS q(network,round_id,lease,lease_until)
 VALUES(p_network,w.round_id,ticket,t+interval '55 seconds')
 ON CONFLICT(network,round_id) DO UPDATE SET lease=excluded.lease,lease_until=excluded.lease_until
 WHERE (q.lease IS NULL OR q.lease_until<=t) AND (q.checked IS NULL OR q.checked<=t-interval '12 seconds');
 IF NOT FOUND THEN RETURN jsonb_build_object('phase','BUSY'); END IF;
 RETURN jsonb_build_object('phase','SCAN','round',w.round_id,'lease',ticket,'opens',w.opens,'closes',w.closes);
EXCEPTION WHEN no_data_found THEN RETURN jsonb_build_object('phase','WINDOW_REQUIRED');
END;
$$;

-- One transaction rechecks the window, expires unrequested claims, opens the previous
-- round and credits carry exactly once. A failed solvency check rolls all money writes back.
CREATE FUNCTION public.multilevel_preview_finish_pool_v2(
 p_network text,p_round bigint,p_lease uuid,p_phase text,p_at timestamptz,
 p_reference text,p_amount text,p_balance text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE q record; w record; t timestamptz; arrival timestamptz; result text:=p_phase;
 notice text; severity integer:=0; tick jsonb; committed numeric; remaining numeric;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_phase IS NULL OR
  p_phase NOT IN ('ALLOCATION_PENDING','TRANSFER_REQUIRED','CONFIRMING','VERIFIED','REVIEW','READ_FAILED')
 THEN RAISE EXCEPTION 'INVALID_SCAN'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||p_network,0));
 SELECT * INTO q FROM veinvite_multilevel_staging.pool_checks_v2
 WHERE network=p_network AND round_id=p_round AND lease=p_lease FOR UPDATE;
 t:=clock_timestamp();
 IF NOT FOUND OR q.lease_until<=t THEN RETURN jsonb_build_object('phase','STALE'); END IF;
 SELECT * INTO w FROM veinvite_multilevel_staging.pool_windows_v2
 WHERE network=p_network AND round_id=p_round AND opens<=t AND closes>t FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('phase','STALE'); END IF;
 IF p_at IS NOT NULL AND (p_phase NOT IN ('CONFIRMING','VERIFIED','REVIEW') OR p_at<w.opens OR p_at>=w.closes OR p_at>t OR NOT isfinite(p_at))
 THEN RAISE EXCEPTION 'TRANSFER_OUTSIDE_ROUND'; END IF;
 arrival:=coalesce(q.first_transfer,p_at);
 IF veinvite_multilevel_staging.pool_status_v2(p_network,p_round)='READY' THEN result:='READY';
 ELSIF p_phase='VERIFIED' THEN
   IF p_reference IS NULL OR p_reference !~ '^0x[0-9a-f]{64}:[0-9]{1,5}$'
     OR p_amount IS NULL OR p_amount !~ '^(0|[1-9][0-9]{0,77})$'
     OR p_balance IS NULL OR p_balance !~ '^(0|[1-9][0-9]{0,77})$' OR p_at IS NULL
   THEN RAISE EXCEPTION 'MISSING_EVIDENCE'; END IF;
   IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.round_books
     WHERE network=p_network AND policy_version='multilevel-v1' AND round_id=p_round-1 AND lifecycle='SEALED')
   THEN result:='SETTLING';
   ELSE
    BEGIN
     INSERT INTO veinvite_multilevel_staging.fresh_v2(network,round_id,amount,reference)
     VALUES(p_network,p_round,p_amount::numeric,p_network||':'||p_reference);
     tick:=public.multilevel_preview_tick_v2(p_network);
     IF tick->>'funding' IS DISTINCT FROM 'FUNDED' OR (tick->>'round')::bigint<>p_round-1
     THEN RAISE EXCEPTION 'FUNDING_INCOMPLETE'; END IF;
     SELECT pool INTO STRICT committed FROM veinvite_multilevel_staging.pool_windows_v2
       WHERE network=p_network AND round_id=p_round;
     SELECT (SELECT coalesce(sum(base+held),0) FROM veinvite_multilevel_staging.wallet_claims_v2 WHERE network=p_network)
       -(SELECT coalesce(sum(amount),0) FROM veinvite_multilevel_staging.refunds_v2 WHERE network=p_network)
       -(SELECT coalesce(sum(amount),0) FROM veinvite_multilevel_staging.transfers_v2
         JOIN veinvite_multilevel_staging.receipts_v2 USING(id) WHERE network=p_network)
       +(SELECT coalesce(sum(f.amount),0) FROM veinvite_multilevel_staging.refunds_v2 f
         WHERE f.network=p_network AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.credit_v2 c
           WHERE (c.network,c.round_id,c.wallet,c.leg)=(f.network,f.round_id,f.wallet,f.leg)))
     INTO remaining;
     IF remaining<0 OR p_balance::numeric<committed+remaining OR clock_timestamp()>=w.closes
     THEN RAISE EXCEPTION 'INSUFFICIENT_OR_EXPIRED'; END IF;
     result:='READY';
    EXCEPTION WHEN OTHERS THEN result:='REVIEW';
    END;
   END IF;
 ELSIF arrival IS NOT NULL AND result IN ('TRANSFER_REQUIRED','ALLOCATION_PENDING') THEN
   -- Never advise the operator to pay again after seeing a transfer, including during a reorg.
   result:='REVIEW';
 END IF;
 IF result<>'READY' AND arrival IS NOT NULL THEN
   severity:=CASE WHEN t>=arrival+interval '10 minutes' THEN 10 WHEN t>=arrival+interval '5 minutes' THEN 5 ELSE 0 END;
 END IF;
 notice:=CASE WHEN severity=10 THEN 'POOL_URGENT_10M' WHEN severity=5 THEN 'POOL_DELAY_5M'
   WHEN result='READY' THEN 'POOL_READY' WHEN result='TRANSFER_REQUIRED' THEN 'POOL_TRANSFER_REQUIRED'
   WHEN result='REVIEW' THEN 'POOL_REVIEW' WHEN result='READ_FAILED' THEN 'POOL_READ_FAILED'
   WHEN result IN ('CONFIRMING','SETTLING') THEN 'POOL_PROCESSING' ELSE 'POOL_ALLOCATION_PENDING' END;
 UPDATE veinvite_multilevel_staging.pool_checks_v2 SET phase=result,first_transfer=arrival,level=severity,
   checked=t,last_notice=notice,lease=NULL,lease_until=NULL WHERE network=p_network AND round_id=p_round;
 RETURN jsonb_build_object('phase',result,'round',p_round,'level',severity,'closes',w.closes,
  'notice',CASE WHEN notice IS DISTINCT FROM q.last_notice THEN notice END);
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_take_pool_v2(text),
 public.multilevel_preview_finish_pool_v2(text,bigint,uuid,text,timestamptz,text,text,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_take_pool_v2(text),
 public.multilevel_preview_finish_pool_v2(text,bigint,uuid,text,timestamptz,text,text,text)
 TO service_role;

CREATE OR REPLACE FUNCTION public.multilevel_preview_pool_v2(p_network text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT (SELECT jsonb_build_object('round',round_id,'state',s.status,
   'pool',CASE WHEN s.status='READY' THEN pool::text END,'closes',closes,'successes',(SELECT count(*) FROM veinvite_multilevel_staging.verified_events e WHERE e.network=p_network AND e.round_id=p.round_id AND e.event_kind='ONBOARDING' AND (e.evidence->>'leaderOnly') IS DISTINCT FROM 'true'))
 FROM veinvite_multilevel_staging.pool_windows_v2 p
 CROSS JOIN LATERAL (SELECT veinvite_multilevel_staging.pool_status_v2(p.network,p.round_id) AS status) s WHERE network=p_network AND opens<=statement_timestamp()
 AND closes>statement_timestamp() AND EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control
 WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY'));
$$;
CREATE OR REPLACE FUNCTION public.multilevel_preview_stats_v2(p_network text,p_root text,p_self boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH current_pool AS (
   SELECT round_id,CASE WHEN veinvite_multilevel_staging.pool_status_v2(network,round_id)='READY' THEN pool END pool,closes FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=p_network
    AND opens<=statement_timestamp() AND closes>statement_timestamp()
 ), stats AS (
   SELECT p.round_id,d.depth,coalesce(f.total,0) AS total,coalesce(f.blocked,0) AS blocked,
   coalesce(f.active,0) AS active,coalesce(f.eligible,0) AS eligible,
   div(div(p.pool*30,100),greatest(1,(SELECT count(*) FROM veinvite_multilevel_staging.member_facts_v2 a
    WHERE a.network=p_network AND a.round_id=p.round_id AND a.current_active AND a.inviter IS NOT NULL))) AS unit
   FROM current_pool p CROSS JOIN generate_series(1,5) d(depth)
   LEFT JOIN veinvite_multilevel_staging.network_facts_v2 f ON f.network=p_network
    AND f.round_id=p.round_id AND f.root=p_root AND f.depth=d.depth
   WHERE EXISTS(SELECT FROM veinvite_multilevel_staging.member_facts_v2 m
     WHERE m.network=p_network AND m.round_id=p.round_id AND m.wallet=p_root AND NOT m.blocked)
 )
 SELECT jsonb_build_object('round',s.round_id,'poolState',veinvite_multilevel_staging.pool_status_v2(p_network,s.round_id),'closes',(SELECT closes FROM current_pool),'levels',jsonb_agg(jsonb_build_object(
   'depth',depth,'total',total,'blocked',blocked,'eligible',eligible,'active',active,
   'estimate',CASE WHEN p_self THEN (active*div(unit*(ARRAY[70,15,8,5,2])[depth],100))::text END
 ) ORDER BY depth),'qualified',CASE WHEN p_self THEN EXISTS(SELECT FROM veinvite_multilevel_staging.verified_round_activity v
  WHERE v.network=p_network AND v.round_id=s.round_id AND v.wallet=p_root) END)
 FROM stats s GROUP BY s.round_id;
$$;
COMMIT;
