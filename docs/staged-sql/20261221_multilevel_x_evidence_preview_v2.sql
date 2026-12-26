-- Grouped testnet only. Existing terminal claims, payout journals and refunds stay immutable.
BEGIN;
DO $guard$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END;
$guard$;
ALTER TABLE veinvite_multilevel_staging.offers_v2
 ADD COLUMN scan_id uuid,
 ADD COLUMN return_reason text CHECK(return_reason IN ('UNSHARED','DELETED','PRIVATE','EDITED'));
CREATE TABLE veinvite_multilevel_staging.x_evidence_v2(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 token uuid NOT NULL REFERENCES veinvite_multilevel_staging.offers_v2(token),
 kind text NOT NULL CHECK(kind IN ('ABSENT','UNLINKED','CANDIDATE','PUBLIC','PRIVATE','EDITED','DELETED','HISTORY')),
 observed timestamptz NOT NULL,
 binding text NOT NULL CHECK(binding ~ '^[a-f0-9]{64}$'),
 scan_id uuid,
 source_ref text CHECK(source_ref ~ '^[a-f0-9]{64}$'),
 UNIQUE(token,scan_id)
);
CREATE INDEX x_evidence_lookup_v2 ON veinvite_multilevel_staging.x_evidence_v2(token,kind,observed);
CREATE UNIQUE INDEX x_review_once_v2 ON veinvite_multilevel_staging.x_evidence_v2(token,source_ref)
 WHERE source_ref IS NOT NULL;
ALTER TABLE veinvite_multilevel_staging.x_evidence_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.x_evidence_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER x_history_immutable BEFORE UPDATE OR DELETE ON veinvite_multilevel_staging.x_evidence_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.forbid_money_history_mutation_v1();

-- Check a registered post during publication and again when its own 24 hours have elapsed.
-- A retry of a prior sweep cannot manufacture another independent negative observation.
CREATE OR REPLACE FUNCTION public.multilevel_preview_due_x_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t timestamptz:=statement_timestamp(); sweep uuid:=gen_random_uuid(); result jsonb;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('x-v2:'||p_network,0));
 WITH due AS MATERIALIZED (
   SELECT a.token,a.wallet,a.round_id,c.confirmed,a.checked,a.state,
     CASE WHEN a.state='HOLDING' AND a.posted<=t-interval '24 hours' THEN 0
          WHEN a.state='HOLDING' THEN 1 ELSE 2 END priority
   FROM veinvite_multilevel_staging.offers_v2 a
   JOIN veinvite_multilevel_staging.wallet_claims_v2 c USING(network,round_id,wallet)
   WHERE a.network=p_network AND (
    (a.state='OFFERED' AND (a.checked IS NULL OR a.checked<=t-interval '2 hours')) OR
    (a.state='HOLDING' AND (a.checked IS NULL OR a.checked<=t-interval '15 minutes') AND (
      (a.posted<=t-interval '24 hours' AND
        (a.checked IS NULL OR a.checked<a.posted+interval '24 hours' OR a.checked<=t-interval '2 hours'))
      OR (a.posted<=t-interval '12 hours' AND (a.checked IS NULL OR a.checked<a.posted+interval '12 hours'))
      OR (a.posted<=t-interval '23 hours' AND (a.checked IS NULL OR a.checked<a.posted+interval '23 hours'))
      OR (a.posted<=t-interval '12 hours' AND a.checked<=t-interval '2 hours'
        AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2 e
          WHERE e.token=a.token AND e.kind='PUBLIC' AND e.observed>=a.posted+interval '12 hours'))
    )))
 ), target AS (
  SELECT * FROM due ORDER BY checked NULLS FIRST,priority,confirmed,token LIMIT 1
 ), picked AS (
  UPDATE veinvite_multilevel_staging.offers_v2 a SET checked=t,scan_id=sweep
  FROM due d JOIN target b USING(wallet,round_id)
  WHERE a.token=d.token AND a.state=d.state AND a.network=p_network
  RETURNING a.token,a.post_id
 )
 SELECT jsonb_build_object('wallet',b.wallet,'opened',b.confirmed,'scan',sweep,
   'offers',jsonb_agg(jsonb_build_object('token',p.token,'post',p.post_id)))
 INTO result FROM target b CROSS JOIN picked p GROUP BY b.wallet,b.confirmed;
 RETURN result;
END;
$$;

-- Binding hashes identify the connected author and referral key without storing account details.
-- Only service code can submit live observations. A client never supplies a verdict.
CREATE FUNCTION public.multilevel_preview_share_check_v2(
 p_network text,p_wallet text,p_token uuid,p_binding text,p_kind text,
 p_post text,p_created timestamptz,p_scan uuid
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o record; t timestamptz; decision text; why text; previous timestamptz; deadline timestamptz;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_binding IS NULL OR p_binding !~ '^[0-9a-f]{64}$'
   OR p_kind IS NULL OR p_kind NOT IN ('ABSENT','UNLINKED','CANDIDATE','PUBLIC','PRIVATE','EDITED')
 THEN RETURN 'UNAVAILABLE'; END IF;
 SELECT a.*,c.confirmed INTO o FROM veinvite_multilevel_staging.offers_v2 a
 JOIN veinvite_multilevel_staging.wallet_claims_v2 c USING(network,round_id,wallet)
 WHERE a.network=p_network AND a.wallet=p_wallet AND a.token=p_token FOR UPDATE OF a;
 IF NOT FOUND OR o.confirmed IS NULL THEN RETURN 'UNAVAILABLE'; END IF;
 t:=clock_timestamp();
 deadline:=o.confirmed+interval '24 hours';
 IF o.state IN ('VERIFIED','RETURNED') THEN RETURN o.state; END IF;
 IF p_scan IS NOT NULL AND (o.scan_id IS DISTINCT FROM p_scan OR o.checked IS NULL OR o.checked<t-interval '15 minutes')
 THEN RETURN 'RETRY'; END IF;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2
    WHERE token=o.token AND kind IN ('PUBLIC','CANDIDATE') AND binding<>p_binding)
 THEN RETURN 'RETRY'; END IF;
 IF p_kind IN ('ABSENT','UNLINKED') THEN
   -- A partial timeline, an unverified possible post or an active hold cannot be expired.
   IF p_post IS NOT NULL OR p_created IS NOT NULL OR o.state<>'OFFERED' OR o.post_id IS NOT NULL OR p_scan IS NULL
     OR o.checked<deadline+interval '1 hour'
     OR EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2
       WHERE token=o.token AND (kind IN ('CANDIDATE','PUBLIC') OR binding<>p_binding OR kind<>p_kind))
   THEN RETURN 'RETRY'; END IF;
   IF p_kind='UNLINKED' THEN
    -- A missing link or a failed OAuth query alone cannot prove that linking never happened.
    IF to_regclass('public.reward_x_promotion_oauth_proofs') IS NULL OR
       to_regclass('public.reward_x_promotion_x_identities') IS NULL THEN RETURN 'RETRY'; END IF;
    IF EXISTS(SELECT FROM public.reward_x_promotion_oauth_proofs WHERE network=p_network AND recipient_wallet=p_wallet)
      OR EXISTS(SELECT FROM public.reward_x_promotion_x_identities WHERE network=p_network AND recipient_wallet=p_wallet)
    THEN RETURN 'RETRY'; END IF;
   END IF;
   SELECT min(observed) INTO previous FROM veinvite_multilevel_staging.x_evidence_v2
   WHERE token=o.token AND kind=p_kind AND binding=p_binding AND scan_id<>p_scan;
   IF previous IS NOT NULL AND previous+interval '1 hour'<=o.checked THEN
     decision:='RETURNED'; why:='UNSHARED';
   END IF;
 ELSIF p_kind='CANDIDATE' THEN
   IF o.state<>'OFFERED' OR EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2
     WHERE token=o.token AND kind='CANDIDATE') THEN RETURN 'RETRY'; END IF;
 ELSE
   IF p_post IS NULL OR p_post !~ '^[0-9]{1,32}$' OR p_created IS NULL OR p_created<o.confirmed
     OR p_created>deadline OR p_created>t OR (o.post_id IS NOT NULL AND
        (p_post<>o.post_id OR p_created IS DISTINCT FROM o.posted))
   THEN RETURN 'INVALID_POST'; END IF;
   IF p_kind IN ('PRIVATE','EDITED') THEN
     IF o.state<>'HOLDING' OR p_scan IS NULL OR t>=o.posted+interval '24 hours'
       OR NOT EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2
          WHERE token=o.token AND kind='PUBLIC' AND binding=p_binding)
     THEN RETURN 'RETRY'; END IF;
     decision:='RETURNED'; why:=p_kind;
   ELSE
     decision:='HOLDING';
     -- Never pay on first discovery after the hold. Require an observation during the
     -- latter half of the hold (or separately verified history) AND a fresh final read.
     IF t>=p_created+interval '24 hours' AND o.state='HOLDING' AND EXISTS(
       SELECT FROM veinvite_multilevel_staging.x_evidence_v2 WHERE token=o.token AND binding=p_binding
         AND (kind='HISTORY' OR (kind='PUBLIC' AND observed>=p_created+interval '12 hours'
           AND observed<p_created+interval '24 hours')))
       AND (CASE WHEN p_scan IS NULL THEN statement_timestamp() ELSE o.checked END)>=p_created+interval '24 hours'
     THEN decision:='VERIFIED'; END IF;
     IF decision='HOLDING' AND o.state='HOLDING' AND EXISTS(
       SELECT FROM veinvite_multilevel_staging.x_evidence_v2 e WHERE e.token=o.token AND e.kind='PUBLIC'
         AND e.observed>=CASE WHEN t>=p_created+interval '24 hours' THEN p_created+interval '24 hours'
                              WHEN t>=p_created+interval '12 hours' THEN p_created+interval '12 hours'
                              ELSE p_created END)
     THEN RETURN 'HOLDING'; END IF;
   END IF;
 END IF;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,scan_id,observed)
 VALUES(o.token,p_kind,p_binding,p_scan,t) ON CONFLICT DO NOTHING;
 IF NOT FOUND OR decision IS NULL THEN RETURN 'RETRY'; END IF;
 UPDATE veinvite_multilevel_staging.offers_v2
 SET state=decision,post_id=coalesce(o.post_id,p_post),posted=coalesce(o.posted,p_created),return_reason=why
 WHERE token=o.token;
 RETURN decision;
EXCEPTION WHEN unique_violation THEN RETURN 'INVALID_POST';
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_observe_v2(text,text,uuid,text,timestamptz,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)
 TO service_role;

-- Operator-only ingestion of independently authenticated, timestamped provider evidence.
-- No browser or service-role access. A history record cannot enqueue a payout.
CREATE FUNCTION veinvite_multilevel_staging.record_x_history_v2(
 net text, offer_token uuid, original_post text, event_kind text, event_at timestamptz, evidence_hash text
) RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE o record; subject text;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(net) OR event_kind IS NULL
   OR event_kind NOT IN ('DELETED','PRIVATE','EDITED','HISTORY')
   OR evidence_hash IS NULL OR evidence_hash !~ '^[a-f0-9]{64}$' OR event_at IS NULL
   OR event_at>clock_timestamp() THEN RETURN 'UNAVAILABLE'; END IF;
 SELECT * INTO o FROM veinvite_multilevel_staging.offers_v2
 WHERE token=offer_token AND network=net AND post_id=original_post FOR UPDATE;
 IF NOT FOUND THEN RETURN 'UNAVAILABLE'; END IF;
 IF o.state<>'HOLDING' THEN RETURN o.state; END IF;
 IF event_at<o.posted OR (event_kind='HISTORY')<>(event_at>=o.posted+interval '24 hours')
 THEN RETURN 'OUTSIDE_WINDOW'; END IF;
 SELECT binding INTO subject FROM veinvite_multilevel_staging.x_evidence_v2
 WHERE token=o.token AND kind='PUBLIC' ORDER BY id LIMIT 1;
 IF subject IS NULL THEN RETURN 'UNAVAILABLE'; END IF;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,observed,source_ref)
 VALUES(o.token,event_kind,subject,event_at,evidence_hash) ON CONFLICT DO NOTHING;
 IF NOT FOUND OR event_kind='HISTORY' THEN RETURN 'HOLDING'; END IF;
 UPDATE veinvite_multilevel_staging.offers_v2 SET state='RETURNED',return_reason=event_kind WHERE token=o.token;
 RETURN 'RETURNED';
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.record_x_history_v2(text,uuid,text,text,timestamptz,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- A refund during an already open window can only fund a subsequent pool.
-- Base expirations still count at the boundary on which they are returned.
CREATE OR REPLACE FUNCTION veinvite_multilevel_staging.fund_v2(net text,r bigint) RETURNS text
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
 WHERE f.network=net AND f.round_id<r
 AND (f.leg='BASE' OR f.recorded<(SELECT opens FROM veinvite_multilevel_staging.pool_windows_v2
       WHERE network=net AND round_id=r))
 AND NOT EXISTS(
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

CREATE OR REPLACE FUNCTION public.multilevel_preview_list_wallet_v2(p_network text,p_wallet text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH claims AS (
  SELECT c.round_id,c.base,c.breakdown,c.confirmed,c.requested,b.closes,
    max(c.round_id) FILTER (WHERE c.confirmed IS NOT NULL) OVER () AS latest_confirmed
  FROM veinvite_multilevel_staging.wallet_claims_v2 c
  JOIN veinvite_multilevel_staging.wallet_rounds_v2 b USING(network,round_id)
  WHERE c.network=p_network AND c.wallet=p_wallet AND c.base>0 AND c.returned IS NULL
    AND b.opens<=statement_timestamp() AND veinvite_multilevel_staging.enabled_v2(p_network)
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'round',c.round_id,'base',c.base::text,'breakdown',c.breakdown,
  'state',CASE WHEN c.confirmed IS NOT NULL THEN 'CONFIRMED' WHEN c.requested IS NOT NULL THEN 'RESERVED' ELSE 'OPEN' END,
  'offers',coalesce(s.offers,'[]'::jsonb),'shareResults',coalesce(s.results,'[]'::jsonb)
 ) ORDER BY c.round_id DESC),'[]'::jsonb)
 FROM claims c
 LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('category',o.category,'token',o.token,
    'amount',o.amount::text,'state',o.state,'deadline',c.confirmed+interval '24 hours',
    'checkAt',o.posted+interval '24 hours','registeredPost',o.post_id,'posted',o.posted,
    'review',CASE WHEN o.state='OFFERED' THEN statement_timestamp()>c.confirmed+interval '24 hours'
                  ELSE statement_timestamp()>=o.posted+interval '24 hours' END) ORDER BY o.pos)
    FILTER (WHERE o.state IN ('OFFERED','HOLDING')) AS offers,
   jsonb_agg(jsonb_build_object('category',o.category,'amount',o.amount::text,
    'reason',CASE WHEN o.state='RETURNED' AND f.amount=o.amount THEN o.return_reason END,
    'state',CASE WHEN o.state='RETURNED' AND f.amount=o.amount THEN 'RETURNED'
      WHEN o.state='VERIFIED' AND t.amount=o.amount AND r.id IS NOT NULL THEN 'PAID'
      WHEN o.state='VERIFIED' AND t.amount=o.amount THEN 'QUEUED'
      ELSE 'REVIEW' END) ORDER BY o.pos)
    FILTER (WHERE o.state IN ('VERIFIED','RETURNED')) AS results,
   bool_or(CASE WHEN o.state='VERIFIED' THEN r.id IS NULL OR t.amount IS DISTINCT FROM o.amount
                WHEN o.state='RETURNED' THEN f.amount IS DISTINCT FROM o.amount
                ELSE true END) AS unresolved
  FROM (
   SELECT x.*,CASE x.category WHEN 'onboarding' THEN 1 WHEN 'active' THEN 2 ELSE 3 END AS pos
   FROM veinvite_multilevel_staging.offers_v2 x
   WHERE x.network=p_network AND x.wallet=p_wallet AND x.round_id=c.round_id
  ) o
  LEFT JOIN veinvite_multilevel_staging.transfers_v2 t
   ON (t.network,t.round_id,t.wallet,t.leg)=(o.network,o.round_id,o.wallet,o.category)
  LEFT JOIN veinvite_multilevel_staging.receipts_v2 r ON r.id=t.id
  LEFT JOIN veinvite_multilevel_staging.refunds_v2 f
   ON (f.network,f.round_id,f.wallet,f.leg)=(o.network,o.round_id,o.wallet,o.category)
 ) s ON true
 WHERE c.closes>statement_timestamp() OR (c.requested IS NOT NULL AND c.confirmed IS NULL)
   OR s.unresolved OR (c.round_id=c.latest_confirmed AND s.results IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_list_wallet_v2(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_list_wallet_v2(text,text) TO service_role;
COMMIT;
