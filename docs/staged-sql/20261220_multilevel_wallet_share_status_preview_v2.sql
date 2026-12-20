BEGIN;
-- Isolated preview only. Project the asynchronous X payout separately from the base.
-- Install after 20261220_multilevel_workers_preview_v2.sql.
DO $guard$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR
    veinvite_multilevel_staging.enabled_v2('mainnet') THEN
   RAISE EXCEPTION 'STAGING_ONLY';
 END IF;
END;
$guard$;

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
    'checkAt',o.posted+interval '24 hours','registeredPost',o.post_id) ORDER BY o.pos)
    FILTER (WHERE o.state IN ('OFFERED','HOLDING')) AS offers,
   jsonb_agg(jsonb_build_object('category',o.category,'amount',o.amount::text,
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
