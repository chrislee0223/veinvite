-- Testnet only. Schedule work separately from the immutable transfer and receipt ledgers.
BEGIN;
DO $guard$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet')
   OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END;
$guard$;

LOCK TABLE veinvite_multilevel_staging.transfers_v2,veinvite_multilevel_staging.journal_v2,
 veinvite_multilevel_staging.receipts_v2 IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE veinvite_multilevel_staging.transfer_work_v2(
 id uuid PRIMARY KEY REFERENCES veinvite_multilevel_staging.transfers_v2,
 network text NOT NULL CHECK (network IN ('testnet','testnet-staging')),
 lane text NOT NULL CHECK (lane IN ('SEND','CHECK')),
 due timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease uuid,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0)
);
ALTER TABLE veinvite_multilevel_staging.transfer_work_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.transfer_work_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX transfer_work_due_v2 ON veinvite_multilevel_staging.transfer_work_v2(network,lane,due,id);

-- A crash after journaling must never make a new signature eligible.
CREATE FUNCTION veinvite_multilevel_staging.schedule_transfer_v2()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='transfers_v2' THEN
  INSERT INTO veinvite_multilevel_staging.transfer_work_v2(id,network,lane)
    VALUES(NEW.id,NEW.network,'SEND');
 ELSIF TG_TABLE_NAME='journal_v2' THEN
  UPDATE veinvite_multilevel_staging.transfer_work_v2 SET lane='CHECK',attempts=0 WHERE id=NEW.id;
 ELSE
  DELETE FROM veinvite_multilevel_staging.transfer_work_v2 WHERE id=NEW.id;
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.schedule_transfer_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER schedule_send_v2 AFTER INSERT ON veinvite_multilevel_staging.transfers_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.schedule_transfer_v2();
CREATE TRIGGER schedule_check_v2 AFTER INSERT ON veinvite_multilevel_staging.journal_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.schedule_transfer_v2();
CREATE TRIGGER finish_check_v2 AFTER INSERT ON veinvite_multilevel_staging.receipts_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.schedule_transfer_v2();
INSERT INTO veinvite_multilevel_staging.transfer_work_v2(id,network,lane,due)
 SELECT q.id,q.network,CASE WHEN j.id IS NULL THEN 'SEND' ELSE 'CHECK' END,least(q.created,statement_timestamp())
 FROM veinvite_multilevel_staging.transfers_v2 q LEFT JOIN veinvite_multilevel_staging.journal_v2 j USING(id)
 LEFT JOIN veinvite_multilevel_staging.receipts_v2 r USING(id) WHERE r.id IS NULL;

CREATE FUNCTION public.multilevel_preview_take_transfer_v2(p_network text,p_lane text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t timestamptz:=clock_timestamp(); picked uuid; ticket uuid:=gen_random_uuid(); result jsonb;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_lane IS NULL OR p_lane NOT IN ('SEND','CHECK')
 THEN RAISE EXCEPTION 'DISABLED'; END IF;
 SELECT w.id INTO picked FROM veinvite_multilevel_staging.transfer_work_v2 w
 WHERE w.network=p_network AND w.lane=p_lane AND w.due<=t
 ORDER BY w.due,w.id LIMIT 1 FOR UPDATE OF w SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET lease=ticket,due=t+interval '90 seconds',
   attempts=least(attempts,1000000)+1 WHERE id=picked;
 SELECT jsonb_build_object('key',q.id,'lease',ticket,'wallet',q.wallet,
    'component',CASE WHEN q.leg='BASE' THEN 'BASE' ELSE 'X' END,
    'round',q.round_id,'amount',q.amount::text,'created',q.created,
    'state',CASE WHEN j.id IS NULL THEN 'READY' ELSE 'SUBMITTED' END,
    'tx',j.tx,'raw',j.raw,'operator',j.signer,'hash',j.hash,'checkpoint',j.checkpoint,
    'outstanding',((SELECT coalesce(sum(base+held),0) FROM veinvite_multilevel_staging.wallet_claims_v2 WHERE network=p_network)
     -(SELECT coalesce(sum(amount),0) FROM veinvite_multilevel_staging.refunds_v2 WHERE network=p_network)
     -(SELECT coalesce(sum(amount),0) FROM veinvite_multilevel_staging.transfers_v2 JOIN veinvite_multilevel_staging.receipts_v2 USING(id)
       WHERE network=p_network))::text)
 INTO STRICT result
 FROM veinvite_multilevel_staging.transfers_v2 q LEFT JOIN veinvite_multilevel_staging.journal_v2 j USING(id)
 LEFT JOIN veinvite_multilevel_staging.receipts_v2 r USING(id)
 WHERE q.network=p_network AND q.id=picked AND r.id IS NULL AND (j.id IS NULL)=(p_lane='SEND');
 RETURN result;
END;
$$;

-- Commit the only bytes that may be broadcast. A stale sender cannot win a replacement lease.
CREATE FUNCTION public.multilevel_preview_commit_send_v2(
 p_network text,p_key text,p_lease uuid,p_tx text,p_raw text,p_operator text,p_hash text,p_checkpoint bigint
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM 1 FROM veinvite_multilevel_staging.transfer_work_v2
 WHERE id=p_key::uuid AND network=p_network AND lease=p_lease AND lane='SEND' AND due>clock_timestamp()
 FOR UPDATE;
 IF NOT FOUND THEN RETURN 'STALE'; END IF;
 RETURN public.multilevel_preview_journal_transfer_v2(p_network,p_key,p_tx,p_raw,p_operator,p_hash,p_checkpoint);
END;
$$;

-- Finishing an attempt only reschedules unfinished work. Receipts remove work atomically.
CREATE FUNCTION public.multilevel_preview_release_transfer_v2(p_network text,p_key text,p_lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET lease=NULL,
    due=clock_timestamp()+make_interval(secs=>CASE
      WHEN attempts=0 THEN 10 WHEN attempts=1 THEN 15 WHEN attempts=2 THEN 30
      WHEN attempts=3 THEN 60 ELSE 120 END)
 WHERE network=p_network AND id=p_key::uuid AND lease=p_lease;
 RETURN FOUND;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.multilevel_preview_next_transfer_v2(text),
 public.multilevel_preview_journal_transfer_v2(text,text,text,text,text,text,bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.multilevel_preview_take_transfer_v2(text,text),
 public.multilevel_preview_commit_send_v2(text,text,uuid,text,text,text,text,bigint),
 public.multilevel_preview_release_transfer_v2(text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_take_transfer_v2(text,text),
 public.multilevel_preview_commit_send_v2(text,text,uuid,text,text,text,text,bigint),
 public.multilevel_preview_release_transfer_v2(text,text,uuid) TO service_role;

-- Recompute from unfinished transfers while holding the cycle's alert lock.
-- A missing round window or a stale health snapshot must not clear a real delay.
CREATE OR REPLACE FUNCTION public.multilevel_preview_alarm_v2(p_network text,p_codes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous text[]; current_codes text[];
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_codes IS NULL OR cardinality(p_codes)>16
   OR EXISTS(SELECT FROM unnest(p_codes) x WHERE x IS NULL OR x NOT IN
   ('ROUND_NOT_OPEN','ROUND_FAILED','X_DISABLED','X_BUDGET_LIMIT','X_LINK_REQUIRED','X_UNAVAILABLE',
    'FUNDING_UNVERIFIED','HEALTH_UNAVAILABLE','PAYMENT_DELAY','X_REVIEW','EXPIRY_DELAY'))
 THEN RAISE EXCEPTION 'INVALID_ALARM'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alarms-v2:'||p_network,0));
 p_codes:=array_remove(p_codes,'PAYMENT_DELAY');
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.transfer_work_v2 w
    JOIN veinvite_multilevel_staging.transfers_v2 t USING(id)
    WHERE w.network=p_network AND t.created<=statement_timestamp()-interval '15 minutes')
 THEN p_codes:=array_append(p_codes,'PAYMENT_DELAY'); END IF;
 current_codes:=ARRAY(SELECT DISTINCT unnest(p_codes) ORDER BY 1);
 SELECT codes INTO previous FROM veinvite_multilevel_staging.worker_alarm_v2 WHERE network=p_network;
 INSERT INTO veinvite_multilevel_staging.worker_alarm_v2 VALUES(p_network,current_codes,clock_timestamp())
 ON CONFLICT(network) DO UPDATE SET codes=EXCLUDED.codes,checked_at=EXCLUDED.checked_at;
 RETURN jsonb_build_object('raised',ARRAY(SELECT unnest(current_codes) EXCEPT SELECT unnest(previous)),
  'resolved',ARRAY(SELECT unnest(previous) EXCEPT SELECT unnest(current_codes)));
END;
$$;

CREATE FUNCTION public.multilevel_preview_payment_watch_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE codes_now text[];
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alarms-v2:'||p_network,0));
 SELECT codes INTO codes_now FROM veinvite_multilevel_staging.worker_alarm_v2 WHERE network=p_network;
 RETURN public.multilevel_preview_alarm_v2(p_network,coalesce(codes_now,ARRAY[]::text[]));
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_payment_watch_v2(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_payment_watch_v2(text) TO service_role;
COMMIT;
