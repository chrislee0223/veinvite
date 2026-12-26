-- Apply after round_views_preview_v2. Preview only. Reads the ledger; changes no amount, claim or payout.
BEGIN;
DO $guard$ BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet')
    OR veinvite_multilevel_staging.enabled_v2('mainnet')
    OR to_regprocedure('veinvite_multilevel_staging.facts_ready_v2(text,bigint)') IS NULL
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END; $guard$;

-- The notice itself is derived from the claim. Only the fact that it was opened is stored,
-- so it cannot be sent twice, and it disappears with the claim, the deadline or the return.
CREATE TABLE veinvite_multilevel_staging.notices_v2(
 network text NOT NULL, round_id bigint NOT NULL, wallet text NOT NULL,
 seen timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(network,round_id,wallet),
 FOREIGN KEY(network,round_id,wallet) REFERENCES veinvite_multilevel_staging.wallet_claims_v2
);
ALTER TABLE veinvite_multilevel_staging.notices_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.notices_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX wallet_claim_history_v2 ON veinvite_multilevel_staging.wallet_claims_v2(network,wallet,round_id DESC)
 WHERE confirmed IS NOT NULL;

-- The same conditions as multilevel_preview_request_wallet_v2: a notice never offers a refused claim.
CREATE FUNCTION public.multilevel_preview_notice_v2(p_network text,p_wallet text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('round',c.round_id,'closes',b.closes,'base',c.base::text,
  'breakdown',(SELECT jsonb_agg(jsonb_build_object('category',i->>'category','baseClaimWei',i->>'baseClaimWei') ORDER BY pos)
    FROM jsonb_array_elements(c.breakdown) WITH ORDINALITY x(i,pos) WHERE (i->>'baseClaimWei')::numeric>0),
  'seen',EXISTS(SELECT FROM veinvite_multilevel_staging.notices_v2 n
    WHERE (n.network,n.round_id,n.wallet)=(c.network,c.round_id,c.wallet)))
 FROM veinvite_multilevel_staging.wallet_claims_v2 c
 JOIN veinvite_multilevel_staging.wallet_rounds_v2 b USING(network,round_id)
 WHERE c.network=p_network AND c.wallet=p_wallet AND c.base>0 AND c.requested IS NULL AND c.returned IS NULL
  AND b.opens<=statement_timestamp() AND b.closes>statement_timestamp()
  AND veinvite_multilevel_staging.enabled_v2(p_network)
 ORDER BY c.round_id DESC LIMIT 1;
$$;

CREATE FUNCTION public.multilevel_preview_notice_seen_v2(p_network text,p_wallet text,p_round bigint)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 INSERT INTO veinvite_multilevel_staging.notices_v2(network,round_id,wallet)
 SELECT p_network,p_round,p_wallet
 WHERE (public.multilevel_preview_notice_v2(p_network,p_wallet)->>'round')::bigint=p_round
 ON CONFLICT DO NOTHING;
$$;

-- Payments with a recorded receipt only, newest first. An X share counts once its own receipt exists.
CREATE FUNCTION public.multilevel_preview_history_v2(p_network text,p_wallet text,p_before bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH page AS (
  SELECT c.* FROM veinvite_multilevel_staging.wallet_claims_v2 c
  WHERE c.network=p_network AND c.wallet=p_wallet AND c.confirmed IS NOT NULL
   AND (p_before IS NULL OR c.round_id<p_before) AND veinvite_multilevel_staging.enabled_v2(p_network)
  ORDER BY c.round_id DESC LIMIT 11
 ), shown AS (SELECT * FROM page ORDER BY round_id DESC LIMIT 10), entries AS (
  SELECT c.round_id,jsonb_build_object('round',c.round_id,'paidAt',c.confirmed,'base',c.base::text,
   'received',(c.base+coalesce(s.paid,0))::text,
   'tx',(SELECT j.tx FROM veinvite_multilevel_staging.transfers_v2 t
     JOIN veinvite_multilevel_staging.receipts_v2 r USING(id) JOIN veinvite_multilevel_staging.journal_v2 j USING(id)
     WHERE (t.network,t.round_id,t.wallet,t.leg)=(c.network,c.round_id,c.wallet,'BASE')),
   'breakdown',(SELECT jsonb_agg(jsonb_build_object('category',i->>'category','baseClaimWei',i->>'baseClaimWei') ORDER BY pos)
     FROM jsonb_array_elements(c.breakdown) WITH ORDINALITY x(i,pos) WHERE (i->>'baseClaimWei')::numeric>0),
   'shares',coalesce(s.items,'[]'::jsonb)) AS entry
  FROM shown c LEFT JOIN LATERAL (
   SELECT sum(o.amount) FILTER(WHERE o.state='VERIFIED' AND t.amount=o.amount AND r.id IS NOT NULL) AS paid,
    jsonb_agg(jsonb_build_object('category',o.category,'amount',o.amount::text,
     'state',CASE WHEN o.state='VERIFIED' AND t.amount=o.amount AND r.id IS NOT NULL THEN 'PAID'
       WHEN o.state='RETURNED' AND f.amount=o.amount THEN 'RETURNED' ELSE 'PENDING' END,
     'paidAt',CASE WHEN o.state='VERIFIED' AND t.amount=o.amount THEN r.paid END,
     'tx',CASE WHEN o.state='VERIFIED' AND t.amount=o.amount AND r.id IS NOT NULL THEN j.tx END)
     ORDER BY CASE o.category WHEN 'onboarding' THEN 1 WHEN 'active' THEN 2 ELSE 3 END) AS items
   FROM veinvite_multilevel_staging.offers_v2 o
   LEFT JOIN veinvite_multilevel_staging.transfers_v2 t
    ON (t.network,t.round_id,t.wallet,t.leg)=(o.network,o.round_id,o.wallet,o.category)
   LEFT JOIN veinvite_multilevel_staging.receipts_v2 r ON r.id=t.id
   LEFT JOIN veinvite_multilevel_staging.journal_v2 j ON j.id=t.id
   LEFT JOIN veinvite_multilevel_staging.refunds_v2 f
    ON (f.network,f.round_id,f.wallet,f.leg)=(o.network,o.round_id,o.wallet,o.category)
   WHERE (o.network,o.round_id,o.wallet)=(c.network,c.round_id,c.wallet)
  ) s ON true
 )
 SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(entry ORDER BY round_id DESC) FROM entries),'[]'::jsonb),
  'next',CASE WHEN (SELECT count(*) FROM page)>10 THEN (SELECT min(round_id) FROM shown) END);
$$;

REVOKE ALL ON FUNCTION public.multilevel_preview_notice_v2(text,text),
 public.multilevel_preview_notice_seen_v2(text,text,bigint),
 public.multilevel_preview_history_v2(text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_notice_v2(text,text),
 public.multilevel_preview_notice_seen_v2(text,text,bigint),
 public.multilevel_preview_history_v2(text,text,bigint) TO service_role;
COMMIT;
