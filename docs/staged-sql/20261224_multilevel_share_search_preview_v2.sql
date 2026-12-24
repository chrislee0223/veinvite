-- Preview only. Apply after x_evidence_preview_v2. Fewer paid searches for shared posts.
-- A wallet that did not share was searched every 2 hours. Four searches are enough:
--  1 hour after payment: most shares are found here, and a found post is not searched again.
--  12 hours: a post from the first half still has its second-half hold check ahead.
--  25 hours: covers the rest of the 24-hour window and is the first proof of absence.
--  2 hours later: the second, independent proof that the return needs.
-- An unavailable search does not count, so it is repeated after 2 hours as before.
-- Eligibility, deadlines, evidence and amounts are unchanged.
BEGIN;
DO $guard$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END;
$guard$;
ALTER TABLE veinvite_multilevel_staging.offers_v2 ADD COLUMN searched timestamptz;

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
   -- A case that stays unresolved for 3 days needs an operator, not a paid read every 2 hours.
   CROSS JOIN LATERAL (SELECT CASE WHEN coalesce(a.posted,c.confirmed)<=t-interval '72 hours'
     THEN interval '24 hours' ELSE interval '2 hours' END gap) g
   WHERE a.network=p_network AND (
    (a.state='OFFERED' AND c.confirmed<=t-interval '1 hour' AND (a.checked IS NULL OR a.checked<=t-g.gap) AND (
      a.searched IS NULL OR c.confirmed<=t-interval '25 hours'
      OR (c.confirmed<=t-interval '12 hours' AND a.searched<c.confirmed+interval '12 hours'))) OR
    (a.state='HOLDING' AND (a.checked IS NULL OR a.checked<=t-interval '15 minutes') AND (
      (a.posted<=t-interval '24 hours' AND
        (a.checked IS NULL OR a.checked<a.posted+interval '24 hours' OR a.checked<=t-g.gap))
      OR (a.posted<=t-interval '12 hours' AND (a.checked IS NULL OR a.checked<a.posted+interval '12 hours'))
      OR (a.posted<=t-interval '23 hours' AND (a.checked IS NULL OR a.checked<a.posted+interval '23 hours'))
      OR (a.posted<=t-interval '12 hours' AND a.checked<=t-g.gap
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

-- Records only that a completed search found nothing. It is not evidence and never returns a reward.
CREATE FUNCTION public.multilevel_preview_share_searched_v2(p_network text,p_scan uuid,p_tokens uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_scan IS NULL OR cardinality(p_tokens)>3
 THEN RAISE EXCEPTION 'INVALID_SEARCH'; END IF;
 UPDATE veinvite_multilevel_staging.offers_v2 SET searched=checked
 WHERE network=p_network AND scan_id=p_scan AND token=ANY(p_tokens) AND state='OFFERED';
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_share_searched_v2(text,uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_share_searched_v2(text,uuid,uuid[]) TO service_role;
COMMIT;
