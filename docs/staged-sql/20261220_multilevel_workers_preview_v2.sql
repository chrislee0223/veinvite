-- Disposable testnet only, installed after the wallet and v1 journal schemas.
BEGIN;
CREATE TABLE veinvite_multilevel_staging.transfers_v2(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 network text NOT NULL,round_id bigint NOT NULL,wallet text NOT NULL,
 leg text NOT NULL CHECK(leg IN ('BASE','onboarding','active','leader')),
 amount numeric(78,0) NOT NULL CHECK(amount>0),
 created timestamptz NOT NULL, UNIQUE(network,round_id,wallet,leg),
 FOREIGN KEY(network,round_id,wallet) REFERENCES veinvite_multilevel_staging.wallet_claims_v2
);
CREATE TABLE veinvite_multilevel_staging.journal_v2(
 id uuid PRIMARY KEY REFERENCES veinvite_multilevel_staging.transfers_v2,
 tx text UNIQUE NOT NULL CHECK(tx ~ '^0x[0-9a-f]{64}$'),
 raw text NOT NULL CHECK(raw ~ '^0x([0-9a-f]{2})+$' AND length(raw)<=32768),
 signer text NOT NULL CHECK(signer ~ '^0x[0-9a-f]{40}$'),
 hash text NOT NULL CHECK(hash ~ '^[0-9a-f]{64}$'),
 checkpoint bigint NOT NULL CHECK(checkpoint>0)
);
CREATE TABLE veinvite_multilevel_staging.receipts_v2(
 id uuid PRIMARY KEY REFERENCES veinvite_multilevel_staging.journal_v2,
 height bigint NOT NULL, paid timestamptz NOT NULL
);
CREATE TABLE veinvite_multilevel_staging.refunds_v2(
 network text NOT NULL,round_id bigint NOT NULL,wallet text NOT NULL,leg text NOT NULL,
 amount numeric(78,0) NOT NULL CHECK(amount>0),
 recorded timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(network,round_id,wallet,leg),
 FOREIGN KEY(network,round_id,wallet) REFERENCES veinvite_multilevel_staging.wallet_claims_v2
);
DO $init$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['transfers_v2','journal_v2','receipts_v2','refunds_v2'] LOOP
  EXECUTE format('ALTER TABLE veinvite_multilevel_staging.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('REVOKE ALL ON veinvite_multilevel_staging.%I FROM PUBLIC,anon,authenticated,service_role',rel);
  EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON veinvite_multilevel_staging.%I
    FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.forbid_money_history_mutation_v1()',rel);
 END LOOP;
END;
$init$;
CREATE FUNCTION veinvite_multilevel_staging.enqueue_v2() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='wallet_claims_v2' THEN
  IF NEW.requested IS NOT NULL AND OLD.requested IS NULL THEN
   INSERT INTO veinvite_multilevel_staging.transfers_v2(network,round_id,wallet,leg,amount,created)
   VALUES(NEW.network,NEW.round_id,NEW.wallet,'BASE',NEW.base,NEW.requested);
  ELSIF NEW.returned IS NOT NULL AND OLD.returned IS NULL THEN
   INSERT INTO veinvite_multilevel_staging.refunds_v2(network,round_id,wallet,leg,amount)
   VALUES(NEW.network,NEW.round_id,NEW.wallet,'BASE',NEW.base+NEW.held);
  END IF;
 ELSIF NEW.state='VERIFIED' AND OLD.state<>'VERIFIED' THEN
  INSERT INTO veinvite_multilevel_staging.transfers_v2(network,round_id,wallet,leg,amount,created)
  VALUES(NEW.network,NEW.round_id,NEW.wallet,NEW.category,NEW.amount,statement_timestamp());
 ELSIF NEW.state='RETURNED' AND OLD.state<>'RETURNED' THEN
  INSERT INTO veinvite_multilevel_staging.refunds_v2(network,round_id,wallet,leg,amount)
  VALUES(NEW.network,NEW.round_id,NEW.wallet,NEW.category,NEW.amount);
 END IF;
 RETURN NEW;
END;
$$;
-- Refuse an in-flight installation. Historical submissions must be reconciled first.
LOCK TABLE veinvite_multilevel_staging.wallet_claims_v2 IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_claims_v2 WHERE requested IS NOT NULL OR returned IS NOT NULL)
 THEN RAISE EXCEPTION 'RECONCILE_PRIOR_CLAIMS'; END IF;
END; $$;
CREATE TRIGGER enqueue_base AFTER UPDATE OF requested,returned ON veinvite_multilevel_staging.wallet_claims_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.enqueue_v2();
CREATE TRIGGER enqueue_x AFTER UPDATE OF state ON veinvite_multilevel_staging.offers_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.enqueue_v2();

CREATE FUNCTION veinvite_multilevel_staging.enabled_v2(net text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(net IN ('testnet','testnet-staging'),false) AND EXISTS(
  SELECT FROM veinvite_multilevel_staging.policy_control WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY');
$$;
CREATE FUNCTION public.multilevel_preview_next_transfer_v2(p_network text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('key',q.id,'wallet',q.wallet,'component',CASE WHEN q.leg='BASE' THEN 'BASE' ELSE 'X' END,
  'round',q.round_id,'amount',q.amount::text,'created',q.created,'state',CASE WHEN j.id IS NULL THEN 'READY' ELSE 'SUBMITTED' END,
  'tx',j.tx,'raw',j.raw,'operator',j.signer,'hash',j.hash,'checkpoint',j.checkpoint,
  'outstanding',((SELECT coalesce(sum(base+held),0) FROM veinvite_multilevel_staging.wallet_claims_v2 WHERE network=p_network)
   -(SELECT coalesce(sum(amount),0) FROM veinvite_multilevel_staging.refunds_v2 WHERE network=p_network)
   -(SELECT coalesce(sum(amount),0) FROM veinvite_multilevel_staging.transfers_v2 JOIN veinvite_multilevel_staging.receipts_v2 USING(id)
     WHERE network=p_network))::text)
 FROM veinvite_multilevel_staging.transfers_v2 q LEFT JOIN veinvite_multilevel_staging.journal_v2 j USING(id)
 LEFT JOIN veinvite_multilevel_staging.receipts_v2 r USING(id)
 WHERE q.network=p_network AND r.id IS NULL AND veinvite_multilevel_staging.enabled_v2(p_network)
 ORDER BY (j.id IS NOT NULL) DESC,q.created,q.id LIMIT 1;
$$;
CREATE FUNCTION public.multilevel_preview_journal_transfer_v2(
 p_network text,p_key text,p_tx text,p_raw text,p_operator text,p_hash text,p_checkpoint bigint
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM veinvite_multilevel_staging.transfers_v2 WHERE id=p_key::uuid AND network=p_network
 AND veinvite_multilevel_staging.enabled_v2(p_network) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'UNAVAILABLE'; END IF;
 INSERT INTO veinvite_multilevel_staging.journal_v2 VALUES(p_key::uuid,p_tx,p_raw,p_operator,p_hash,p_checkpoint)
 ON CONFLICT(id) DO NOTHING;
 RETURN CASE WHEN FOUND THEN 'JOURNALED' ELSE 'ALREADY_JOURNALED' END;
END;
$$;
CREATE FUNCTION public.multilevel_preview_confirm_transfer_v2(
 p_network text,p_key text,p_tx text,p_operator text,p_wallet text,p_amount text,p_hash text,
 p_block bigint,p_finalized bigint,p_timestamp bigint
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE q record; paid_at timestamptz:=to_timestamp(p_timestamp);
BEGIN
 SELECT t.* INTO STRICT q FROM veinvite_multilevel_staging.transfers_v2 t
 JOIN veinvite_multilevel_staging.journal_v2 j USING(id)
 WHERE t.network=p_network AND t.id=p_key::uuid AND j.tx=p_tx AND j.signer=p_operator AND j.hash=p_hash
 AND t.wallet=p_wallet AND t.amount::text=p_amount AND p_block>j.checkpoint AND p_finalized>=p_block
 AND paid_at BETWEEN t.created AND clock_timestamp() AND veinvite_multilevel_staging.enabled_v2(p_network)
 FOR UPDATE OF t;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.receipts_v2 WHERE id=q.id AND height=p_block AND paid=paid_at)
 THEN RETURN 'ALREADY_CONFIRMED'; END IF;
 INSERT INTO veinvite_multilevel_staging.receipts_v2 VALUES(q.id,p_block,paid_at);
 IF q.leg='BASE' THEN
  PERFORM veinvite_multilevel_staging.confirm_wallet_v2(p_network,q.round_id,q.wallet,p_tx,paid_at);
 END IF;
 RETURN 'CONFIRMED';
END;
$$;

-- One scheduled invocation, one author. Absence from a timeline is never proof of deletion.
ALTER TABLE veinvite_multilevel_staging.offers_v2 ADD COLUMN checked timestamptz;
CREATE INDEX pending_x_v2 ON veinvite_multilevel_staging.offers_v2(network,checked,posted)
 WHERE state IN ('OFFERED','HOLDING');
CREATE FUNCTION public.multilevel_preview_due_x_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE target record; result jsonb; t timestamptz:=statement_timestamp();
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('x-v2:'||p_network,0));
 SELECT a.wallet,a.round_id,c.confirmed INTO target FROM veinvite_multilevel_staging.offers_v2 a
 JOIN veinvite_multilevel_staging.wallet_claims_v2 c USING(network,round_id,wallet)
 WHERE a.network=p_network AND (a.checked IS NULL OR a.checked<=t-interval '15 minutes')
 AND ((a.state='HOLDING' AND a.posted<=t-interval '24 hours') OR
  (a.state='OFFERED' AND (a.checked IS NULL OR a.checked<=t-interval '2 hours')))
 ORDER BY (a.state='HOLDING') DESC,a.checked NULLS FIRST,c.confirmed,a.token LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 WITH picked AS (
  UPDATE veinvite_multilevel_staging.offers_v2 SET checked=t WHERE network=p_network
   AND wallet=target.wallet AND round_id=target.round_id
   AND ((state='HOLDING' AND posted<=t-interval '24 hours') OR state='OFFERED')
  RETURNING token,post_id
 ) SELECT jsonb_agg(jsonb_build_object('token',token,'post',post_id)) INTO result FROM picked;
 RETURN jsonb_build_object('wallet',target.wallet,'opened',target.confirmed,'offers',result);
END;
$$;

-- The returned delta is diagnostic. Use the durable refund ledger for reconciliation.
CREATE FUNCTION public.multilevel_preview_tick_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w record; old_round bigint; released numeric:=0; t timestamptz:=statement_timestamp();
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||p_network,0));
 FOR old_round IN SELECT DISTINCT c.round_id FROM veinvite_multilevel_staging.wallet_claims_v2 c
  JOIN veinvite_multilevel_staging.wallet_rounds_v2 b USING(network,round_id)
  WHERE c.network=p_network AND b.closes<=t AND c.returned IS NULL AND c.requested IS NULL AND c.base>0
 LOOP
  released:=released+veinvite_multilevel_staging.close_wallet_round_v2(p_network,old_round);
 END LOOP;
 SELECT * INTO STRICT w FROM veinvite_multilevel_staging.pool_windows_v2
  WHERE network=p_network AND opens<=t AND t<closes;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.round_books WHERE network=p_network
  AND policy_version='multilevel-v1' AND round_id=w.round_id-1 AND lifecycle='SEALED')
 THEN RETURN jsonb_build_object('state','WAITING_FOR_SEAL','returned',released::text); END IF;
 PERFORM veinvite_multilevel_staging.open_wallet_round_v2(p_network,w.round_id-1,w.opens,w.closes);
 RETURN jsonb_build_object('state','OPEN','round',w.round_id-1,'returned',released::text,
    'funding',veinvite_multilevel_staging.fund_v2(p_network,w.round_id));
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.enabled_v2(text),veinvite_multilevel_staging.enqueue_v2()
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.multilevel_preview_tick_v2(text),public.multilevel_preview_due_x_v2(text),
 public.multilevel_preview_next_transfer_v2(text),
 public.multilevel_preview_journal_transfer_v2(text,text,text,text,text,text,bigint),
 public.multilevel_preview_confirm_transfer_v2(text,text,text,text,text,text,text,bigint,bigint,bigint)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_tick_v2(text),public.multilevel_preview_due_x_v2(text),
 public.multilevel_preview_next_transfer_v2(text),
 public.multilevel_preview_journal_transfer_v2(text,text,text,text,text,text,bigint),
 public.multilevel_preview_confirm_transfer_v2(text,text,text,text,text,text,text,bigint,bigint,bigint)
 TO service_role;

-- Optional funding path. Only an independently reconciled NEW allocation is accepted.
-- Never supply the full wallet balance, an existing budget or a user-submitted value.
CREATE TABLE veinvite_multilevel_staging.fresh_v2(
 network text NOT NULL,round_id bigint NOT NULL,amount numeric(78,0) NOT NULL CHECK(amount>=0 AND amount<1e78),
 reference text UNIQUE NOT NULL CHECK(length(reference)>0),
 PRIMARY KEY(network,round_id),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.pool_windows_v2
);
CREATE TABLE veinvite_multilevel_staging.credit_v2(
 network text NOT NULL,round_id bigint NOT NULL,wallet text NOT NULL,leg text NOT NULL,
 destination bigint NOT NULL CHECK(destination>round_id),
 PRIMARY KEY(network,round_id,wallet,leg),
 FOREIGN KEY(network,round_id,wallet,leg) REFERENCES veinvite_multilevel_staging.refunds_v2,
 FOREIGN KEY(network,destination) REFERENCES veinvite_multilevel_staging.fresh_v2
);
CREATE TABLE veinvite_multilevel_staging.funded_v2(
 network text NOT NULL,round_id bigint NOT NULL,
 fresh numeric(78,0) NOT NULL,expired numeric(78,0) NOT NULL,prior numeric(78,0) NOT NULL,
 PRIMARY KEY(network,round_id),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.fresh_v2
);
DO $init$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['fresh_v2','credit_v2','funded_v2'] LOOP
  EXECUTE format('ALTER TABLE veinvite_multilevel_staging.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('REVOKE ALL ON veinvite_multilevel_staging.%I FROM PUBLIC,anon,authenticated,service_role',rel);
  EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON veinvite_multilevel_staging.%I
    FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.forbid_money_history_mutation_v1()',rel);
 END LOOP;
END;
$init$;
CREATE FUNCTION veinvite_multilevel_staging.fund_v2(net text,r bigint) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE deposit numeric; expired numeric; prior numeric; total numeric; a numeric; b numeric; c numeric;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||net,0));
 SELECT amount INTO deposit FROM veinvite_multilevel_staging.fresh_v2 WHERE network=net AND round_id=r;
 IF NOT FOUND THEN RETURN 'NO_NEW_ALLOCATION'; END IF;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.funded_v2 WHERE network=net AND round_id=r)
 THEN RETURN 'ALREADY_FUNDED'; END IF;
 IF NOT veinvite_multilevel_staging.enabled_v2(net) OR NOT EXISTS(
   SELECT FROM veinvite_multilevel_staging.round_books WHERE network=net AND round_id=r-1
   AND policy_version='multilevel-v1' AND lifecycle='SEALED')
 THEN RAISE EXCEPTION 'PRIOR_ROUND_UNSEALED'; END IF;
 -- The blank window is a reservation. A nonzero pool or existing book cannot be topped up.
 PERFORM 1 FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=net AND round_id=r AND pool=0
 AND opens<=statement_timestamp() AND closes>statement_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREEXISTING_OR_CLOSED_POOL'; END IF;
 INSERT INTO veinvite_multilevel_staging.credit_v2
 SELECT f.network,f.round_id,f.wallet,f.leg,r FROM veinvite_multilevel_staging.refunds_v2 f
 WHERE f.network=net AND f.round_id<r AND NOT EXISTS(
  SELECT FROM veinvite_multilevel_staging.credit_v2 h WHERE h.network=f.network
  AND h.round_id=f.round_id AND h.wallet=f.wallet AND h.leg=f.leg);
 SELECT coalesce(sum(f.amount),0) INTO expired FROM veinvite_multilevel_staging.refunds_v2 f
 JOIN veinvite_multilevel_staging.credit_v2 h USING(network,round_id,wallet,leg)
 WHERE h.network=net AND h.destination=r;
 SELECT coalesce(sum(amount_wei),0) INTO prior FROM veinvite_multilevel_staging.return_ledger
 WHERE network=net AND destination_round_id=r AND policy_version='multilevel-v1';
 total:=deposit+expired+prior;
 a:=div(total*60,100); b:=div(total*30,100); c:=div(total*10,100);
 INSERT INTO veinvite_multilevel_staging.round_books(network,policy_version,round_id,participant_pool_wei,
  budget_onboarding_wei,budget_active_wei,budget_leader_wei,budget_dust_wei)
 VALUES(net,'multilevel-v1',r,total,a,b,c,total-a-b-c);
 UPDATE veinvite_multilevel_staging.pool_windows_v2 SET pool=total WHERE network=net AND round_id=r;
 INSERT INTO veinvite_multilevel_staging.funded_v2 VALUES(net,r,deposit,expired,prior);
 RETURN 'FUNDED';
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.fund_v2(text,bigint) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;

-- Private diagnostics only. Never return identities, post IDs, amounts or signed bytes.
BEGIN;
CREATE FUNCTION public.multilevel_preview_health_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t timestamptz:=statement_timestamp(); w record;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 SELECT * INTO STRICT w FROM veinvite_multilevel_staging.pool_windows_v2
 WHERE network=p_network AND opens<=t AND t<closes;
 RETURN jsonb_build_object(
  'funded',EXISTS(SELECT FROM veinvite_multilevel_staging.funded_v2 WHERE network=p_network AND round_id=w.round_id),
  'opened',EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2 WHERE network=p_network
   AND round_id=w.round_id-1 AND opens=w.opens AND closes=w.closes),
  'stalePayments',(SELECT count(*) FROM veinvite_multilevel_staging.transfers_v2 q
    LEFT JOIN veinvite_multilevel_staging.receipts_v2 r USING(id)
    WHERE q.network=p_network AND r.id IS NULL AND q.created<=t-interval '15 minutes'),
  'staleShares',(SELECT count(*) FROM veinvite_multilevel_staging.offers_v2 o
    JOIN veinvite_multilevel_staging.wallet_claims_v2 c USING(network,round_id,wallet)
    WHERE o.network=p_network AND ((o.state='OFFERED' AND c.confirmed<=t-interval '24 hours')
     OR (o.state='HOLDING' AND o.posted<=t-interval '25 hours'))),
  'expiredClaims',(SELECT count(*) FROM veinvite_multilevel_staging.wallet_claims_v2 c
    JOIN veinvite_multilevel_staging.wallet_rounds_v2 b USING(network,round_id)
    WHERE c.network=p_network AND b.closes<=t AND c.requested IS NULL AND c.returned IS NULL AND c.base>0)
 );
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_health_v2(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_health_v2(text) TO service_role;
COMMIT;

BEGIN;
CREATE TABLE veinvite_multilevel_staging.worker_alarm_v2(
 network text PRIMARY KEY CHECK(network IN ('testnet','testnet-staging')),
 codes text[] NOT NULL, checked_at timestamptz NOT NULL
);
ALTER TABLE veinvite_multilevel_staging.worker_alarm_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.worker_alarm_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.multilevel_preview_alarm_v2(p_network text,p_codes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous text[]; current_codes text[];
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_codes IS NULL OR cardinality(p_codes)>16
   OR EXISTS(SELECT FROM unnest(p_codes) x WHERE x IS NULL OR x NOT IN
   ('ROUND_NOT_OPEN','ROUND_FAILED','X_DISABLED','X_BUDGET_LIMIT','X_LINK_REQUIRED','X_UNAVAILABLE',
    'FUNDING_UNVERIFIED','HEALTH_UNAVAILABLE','PAYMENT_DELAY','X_REVIEW','EXPIRY_DELAY'))
 THEN RAISE EXCEPTION 'INVALID_ALARM'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alarms-v2:'||p_network,0));
 current_codes:=ARRAY(SELECT DISTINCT unnest(p_codes) ORDER BY 1);
 SELECT codes INTO previous FROM veinvite_multilevel_staging.worker_alarm_v2 WHERE network=p_network;
 INSERT INTO veinvite_multilevel_staging.worker_alarm_v2 VALUES(p_network,current_codes,clock_timestamp())
 ON CONFLICT(network) DO UPDATE SET codes=EXCLUDED.codes,checked_at=EXCLUDED.checked_at;
 RETURN jsonb_build_object('raised',ARRAY(SELECT unnest(current_codes) EXCEPT SELECT unnest(previous)),
  'resolved',ARRAY(SELECT unnest(previous) EXCEPT SELECT unnest(current_codes)));
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_alarm_v2(text,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_alarm_v2(text,text[]) TO service_role;
COMMIT;
