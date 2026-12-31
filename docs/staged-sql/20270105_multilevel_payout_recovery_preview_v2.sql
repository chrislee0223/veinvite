-- Additive payout recovery. Keep this ledger and its immutable evidence on rollback.
-- Before application rollback, stop new payouts and reconcile outstanding replacement attempts.
-- The old app follows the current journal but does not recheck prior attempts or replace them.
-- Do not restore the old journal readers once replacement attempts exist. Stop payouts for review if needed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF to_regclass('veinvite_multilevel_staging.payout_attempts_v2') IS NOT NULL
 THEN RAISE EXCEPTION 'PAYOUT_RECOVERY_ALREADY_INSTALLED'; END IF;
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
 IF to_regclass('veinvite_multilevel_staging.journal_v2') IS NULL
 OR to_regclass('veinvite_multilevel_staging.receipts_v2') IS NULL
 OR to_regclass('veinvite_multilevel_staging.transfer_work_v2') IS NULL
 OR to_regprocedure('public.multilevel_preview_commit_send_v2(text,text,uuid,text,text,text,text,bigint)') IS NULL
 THEN RAISE EXCEPTION 'PAYOUT_RECOVERY_SCHEMA_DRIFT'; END IF;
END $guard$;
LOCK TABLE veinvite_multilevel_staging.transfers_v2,veinvite_multilevel_staging.journal_v2,
 veinvite_multilevel_staging.receipts_v2,veinvite_multilevel_staging.transfer_work_v2 IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE veinvite_multilevel_staging.payout_attempts_v2(
 id uuid NOT NULL REFERENCES veinvite_multilevel_staging.journal_v2,
 seq integer NOT NULL CHECK(seq>0),
 tx text UNIQUE NOT NULL CHECK(tx ~ '^0x[0-9a-f]{64}$'),
 raw text NOT NULL CHECK(raw ~ '^0x([0-9a-f]{2})+$' AND length(raw)<=32768),
 signer text NOT NULL CHECK(signer ~ '^0x[0-9a-f]{40}$'),
 hash text NOT NULL CHECK(hash ~ '^[0-9a-f]{64}$'),
 checkpoint bigint NOT NULL CHECK(checkpoint>0),
 PRIMARY KEY(id,seq)
);
INSERT INTO veinvite_multilevel_staging.payout_attempts_v2
 SELECT id,1,tx,raw,signer,hash,checkpoint FROM veinvite_multilevel_staging.journal_v2;
CREATE TABLE veinvite_multilevel_staging.payout_observations_v2(
 id uuid NOT NULL,seq integer NOT NULL,lease uuid NOT NULL,execution uuid NOT NULL,
 reason text NOT NULL CHECK(reason IN ('EXPIRED','REVERTED')),
 finalized bigint NOT NULL,boundary bigint NOT NULL,
 observed timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(id,seq,lease), UNIQUE(id,seq,execution),
 FOREIGN KEY(id,seq) REFERENCES veinvite_multilevel_staging.payout_attempts_v2,
 CHECK(boundary>0 AND (reason='EXPIRED' AND finalized>boundary OR reason='REVERTED' AND finalized>=boundary))
);
CREATE TABLE veinvite_multilevel_staging.payout_dead_v2(
 id uuid NOT NULL,seq integer NOT NULL,lease uuid NOT NULL,
 PRIMARY KEY(id,seq),
 FOREIGN KEY(id,seq,lease) REFERENCES veinvite_multilevel_staging.payout_observations_v2
);
CREATE TABLE veinvite_multilevel_staging.payout_halts_v2(
 id uuid PRIMARY KEY REFERENCES veinvite_multilevel_staging.journal_v2,
 tx text NOT NULL,reason text NOT NULL CHECK(reason IN ('REVERT_LIMIT','PRIOR_SUCCESS')),
 observed timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $permissions$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['payout_attempts_v2','payout_observations_v2','payout_dead_v2','payout_halts_v2'] LOOP
  EXECUTE format('ALTER TABLE veinvite_multilevel_staging.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('REVOKE ALL ON veinvite_multilevel_staging.%I FROM PUBLIC,anon,authenticated,service_role',rel);
  EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON veinvite_multilevel_staging.%I FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.forbid_money_history_mutation_v1()',rel);
 END LOOP;
END $permissions$;
CREATE FUNCTION veinvite_multilevel_staging.record_first_payout_v2() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO veinvite_multilevel_staging.payout_attempts_v2 VALUES(NEW.id,1,NEW.tx,NEW.raw,NEW.signer,NEW.hash,NEW.checkpoint);
 RETURN NEW;
END;
$$;
CREATE TRIGGER record_first_payout AFTER INSERT ON veinvite_multilevel_staging.journal_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.record_first_payout_v2();
CREATE VIEW veinvite_multilevel_staging.current_payout_v2 AS
 SELECT DISTINCT ON(id) * FROM veinvite_multilevel_staging.payout_attempts_v2 ORDER BY id,seq DESC;
REVOKE ALL ON veinvite_multilevel_staging.current_payout_v2 FROM PUBLIC,anon,authenticated,service_role;

-- All replacement operations serialize with final confirmation on the transfer row, then on its work lease.
CREATE FUNCTION veinvite_multilevel_staging.lock_payout_recovery_v2(net text,k uuid,ticket uuid,old_tx text)
 RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE pos integer;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(net) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM 1 FROM veinvite_multilevel_staging.transfers_v2 WHERE id=k AND network=net FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM veinvite_multilevel_staging.transfer_work_v2
 WHERE id=k AND network=net AND lease=ticket AND lane='CHECK' AND due>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM veinvite_multilevel_staging.receipts_v2 WHERE id=k)
 OR EXISTS(SELECT FROM veinvite_multilevel_staging.payout_halts_v2 WHERE id=k) THEN RETURN NULL; END IF;
 SELECT seq INTO pos FROM veinvite_multilevel_staging.current_payout_v2 WHERE id=k AND tx=old_tx;
 RETURN pos;
END;
$$;
CREATE FUNCTION veinvite_multilevel_staging.payout_retry_ready_v2(k uuid,pos integer,ticket uuid)
 RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(
  SELECT FROM veinvite_multilevel_staging.payout_observations_v2 o
  WHERE o.id=k AND o.seq=pos AND o.lease=ticket AND (
   o.reason='REVERTED' AND (SELECT count(*) FROM veinvite_multilevel_staging.payout_dead_v2 d
     JOIN veinvite_multilevel_staging.payout_observations_v2 p USING(id,seq,lease) WHERE d.id=k AND p.reason='REVERTED')<2
   OR o.reason='EXPIRED' AND EXISTS(SELECT FROM veinvite_multilevel_staging.payout_observations_v2 p
    WHERE p.id=k AND p.seq=pos AND p.lease<>ticket AND p.execution<>o.execution AND p.reason=o.reason AND p.boundary=o.boundary
     AND p.finalized<=o.finalized AND p.observed<=o.observed-make_interval(secs=>least(3600,30*power(2,least(pos-1,7)))::integer))
  )
 );
$$;
CREATE FUNCTION public.multilevel_preview_payout_observe_v2(p_network text,p_key text,p_lease uuid,p_execution uuid,p_tx text,
 p_reason text,p_finalized bigint,p_boundary bigint)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE k uuid:=p_key::uuid; pos integer;
BEGIN
 pos:=veinvite_multilevel_staging.lock_payout_recovery_v2(p_network,k,p_lease,p_tx);
 IF pos IS NULL THEN RETURN 'STALE'; END IF;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.current_payout_v2 a
  WHERE a.id=k AND p_finalized>=a.checkpoint AND (p_reason<>'REVERTED' OR p_boundary>a.checkpoint))
 THEN RETURN 'WAIT'; END IF;
 INSERT INTO veinvite_multilevel_staging.payout_observations_v2(id,seq,lease,execution,reason,finalized,boundary)
 VALUES(k,pos,p_lease,p_execution,p_reason,p_finalized,p_boundary) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 'WAIT'; END IF;
 IF p_reason='REVERTED' AND (SELECT count(*) FROM veinvite_multilevel_staging.payout_dead_v2 d
    JOIN veinvite_multilevel_staging.payout_observations_v2 o USING(id,seq,lease)
    WHERE d.id=k AND o.reason='REVERTED')>=2 THEN
  INSERT INTO veinvite_multilevel_staging.payout_dead_v2 VALUES(k,pos,p_lease);
  INSERT INTO veinvite_multilevel_staging.payout_halts_v2(id,tx,reason) VALUES(k,p_tx,'REVERT_LIMIT');
  RETURN 'HALTED';
 END IF;
 RETURN CASE WHEN veinvite_multilevel_staging.payout_retry_ready_v2(k,pos,p_lease) THEN 'READY' ELSE 'WAIT' END;
END;
$$;
CREATE FUNCTION public.multilevel_preview_payout_halt_v2(p_network text,p_key text,p_lease uuid,p_tx text,p_prior text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE k uuid:=p_key::uuid; pos integer;
BEGIN
 pos:=veinvite_multilevel_staging.lock_payout_recovery_v2(p_network,k,p_lease,p_tx);
 IF pos IS NULL OR NOT EXISTS(SELECT FROM veinvite_multilevel_staging.payout_attempts_v2 a
   JOIN veinvite_multilevel_staging.payout_dead_v2 d USING(id,seq)
   WHERE a.id=k AND a.seq<pos AND a.tx=p_prior) THEN RETURN false; END IF;
 INSERT INTO veinvite_multilevel_staging.payout_halts_v2(id,tx,reason) VALUES(k,p_prior,'PRIOR_SUCCESS');
 RETURN true;
END;
$$;
CREATE FUNCTION public.multilevel_preview_payout_retry_v2(p_network text,p_key text,p_lease uuid,p_old text,
 p_tx text,p_raw text,p_operator text,p_hash text,p_checkpoint bigint)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE k uuid:=p_key::uuid; pos integer;
BEGIN
 -- The live bridge installs pause_v1. Preserve its emergency guard in both initial and replacement sends.
 IF p_network='mainnet' AND (to_regprocedure('veinvite_multilevel_staging.pause_v1(boolean)') IS NOT NULL
 OR EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control WHERE production_activated_at IS NOT NULL)) THEN
  IF NOT EXISTS(SELECT FROM public.reward_runtime_config WHERE id=1 AND mainnet_funded_rewards_enabled AND NOT emergency_rewards_paused)
  THEN RAISE EXCEPTION 'EMERGENCY_REWARD_PAUSE'; END IF;
 END IF;
 pos:=veinvite_multilevel_staging.lock_payout_recovery_v2(p_network,k,p_lease,p_old);
 IF pos IS NULL OR NOT veinvite_multilevel_staging.payout_retry_ready_v2(k,pos,p_lease) THEN RETURN 'STALE'; END IF;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.current_payout_v2 a
   JOIN veinvite_multilevel_staging.payout_observations_v2 o USING(id,seq)
   WHERE a.id=k AND o.lease=p_lease AND a.hash=p_hash AND p_checkpoint>=o.finalized AND p_checkpoint>=a.checkpoint)
 THEN RAISE EXCEPTION 'PAYOUT_RETRY_MISMATCH'; END IF;
 INSERT INTO veinvite_multilevel_staging.payout_dead_v2 VALUES(k,pos,p_lease);
 INSERT INTO veinvite_multilevel_staging.payout_attempts_v2 VALUES(k,pos+1,p_tx,p_raw,p_operator,p_hash,p_checkpoint);
 DELETE FROM veinvite_multilevel_staging.payment_seen_v2 WHERE id=k;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET attempts=0 WHERE id=k AND lease=p_lease;
 RETURN 'JOURNALED';
END;
$$;
-- No direct table writes; only these lease-bound RPCs may append recovery evidence.
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.record_first_payout_v2(),
 veinvite_multilevel_staging.lock_payout_recovery_v2(text,uuid,uuid,text),
 veinvite_multilevel_staging.payout_retry_ready_v2(uuid,integer,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.multilevel_preview_payout_observe_v2(text,text,uuid,uuid,text,text,bigint,bigint),
 public.multilevel_preview_payout_halt_v2(text,text,uuid,text,text),
 public.multilevel_preview_payout_retry_v2(text,text,uuid,text,text,text,text,text,bigint)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_payout_observe_v2(text,text,uuid,uuid,text,text,bigint,bigint),
 public.multilevel_preview_payout_halt_v2(text,text,uuid,text,text),
 public.multilevel_preview_payout_retry_v2(text,text,uuid,text,text,text,text,text,bigint) TO service_role;

CREATE FUNCTION pg_temp.payout_swap(body text,old_text text,new_text text,times integer DEFAULT 1) RETURNS text
 LANGUAGE plpgsql AS $$
BEGIN
 old_text:=replace(old_text,chr(13),''); new_text:=replace(new_text,chr(13),'');
 IF length(body)-length(replace(body,old_text,''))<>times*length(old_text)
 THEN RAISE EXCEPTION 'PAYOUT_RECOVERY_SOURCE_DRIFT %',left(old_text,60); END IF;
 RETURN replace(body,old_text,new_text);
END;
$$;
DO $edit$
DECLARE body text;
BEGIN
 body:=replace(pg_get_functiondef('public.multilevel_preview_take_transfer_v2(text,text)'::regprocedure),chr(13),'');
 body:=pg_temp.payout_swap(body,'LEFT JOIN veinvite_multilevel_staging.journal_v2 j','LEFT JOIN veinvite_multilevel_staging.current_payout_v2 j');
 body:=pg_temp.payout_swap(body,'WHERE w.network=p_network AND w.lane=p_lane AND w.due<=t',
 $new$WHERE w.network=p_network AND w.lane=p_lane AND w.due<=t
 AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.payout_halts_v2 h WHERE h.id=w.id)$new$);
 EXECUTE pg_temp.payout_swap(body,'''checkpoint'',j.checkpoint,',
 $new$'checkpoint',j.checkpoint,'recovery',1,
 'priorAttempts',coalesce((SELECT jsonb_agg(jsonb_build_object('tx',a.tx,'raw',a.raw,'reason',o.reason) ORDER BY a.seq)
 FROM veinvite_multilevel_staging.payout_attempts_v2 a JOIN veinvite_multilevel_staging.payout_dead_v2 d USING(id,seq)
 JOIN veinvite_multilevel_staging.payout_observations_v2 o USING(id,seq,lease) WHERE a.id=q.id AND a.seq<j.seq),'[]'::jsonb),$new$);
 body:=replace(pg_get_functiondef('public.multilevel_preview_confirm_transfer_v2(text,text,text,text,text,text,text,bigint,bigint,bigint)'::regprocedure),chr(13),'');
 body:=pg_temp.payout_swap(body,'JOIN veinvite_multilevel_staging.journal_v2 j','JOIN veinvite_multilevel_staging.current_payout_v2 j');
 -- Acquire the lock before reading current_payout, not as part of the snapshot that reads it.
 EXECUTE pg_temp.payout_swap(body,' SELECT t.* INTO STRICT q',
 $new$ PERFORM 1 FROM veinvite_multilevel_staging.transfers_v2 WHERE id=p_key::uuid AND network=p_network FOR UPDATE;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.payout_halts_v2 WHERE id=p_key::uuid)
 THEN RAISE EXCEPTION 'PAYOUT_HALTED'; END IF;
 SELECT t.* INTO STRICT q$new$);
 body:=replace(pg_get_functiondef('public.multilevel_preview_payment_seen_v2(text,text,uuid,text,text,numeric,bigint)'::regprocedure),chr(13),'');
 EXECUTE pg_temp.payout_swap(body,'JOIN veinvite_multilevel_staging.journal_v2 j','JOIN veinvite_multilevel_staging.current_payout_v2 j');
 body:=replace(pg_get_functiondef('public.multilevel_preview_history_v2(text,text,bigint)'::regprocedure),chr(13),'');
 EXECUTE pg_temp.payout_swap(body,'JOIN veinvite_multilevel_staging.journal_v2 j','JOIN veinvite_multilevel_staging.current_payout_v2 j',2);
 body:=replace(pg_get_functiondef('public.multilevel_preview_alarm_v2(text,text[])'::regprocedure),chr(13),'');
 body:=pg_temp.payout_swap(body,$old$'PAYMENT_DELAY','X_REVIEW'$old$,$new$'PAYMENT_DELAY','PAYOUT_GAS_LOW','PAYOUT_RECOVERY_STOPPED','X_REVIEW'$new$);
 EXECUTE pg_temp.payout_swap(body,' current_codes:=ARRAY(SELECT DISTINCT unnest(p_codes) ORDER BY 1);',
 $new$ p_codes:=array_remove(p_codes,'PAYOUT_RECOVERY_STOPPED');
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.payout_halts_v2 h
   JOIN veinvite_multilevel_staging.transfers_v2 t USING(id) WHERE t.network=p_network)
 THEN p_codes:=array_append(p_codes,'PAYOUT_RECOVERY_STOPPED'); END IF;
 current_codes:=ARRAY(SELECT DISTINCT unnest(p_codes) ORDER BY 1);$new$);
END $edit$;
DROP FUNCTION pg_temp.payout_swap(text,text,text,integer);
COMMIT;
