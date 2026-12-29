-- The two numbers above the ranking tables: people who came through an invite, and how many of them were
-- active in this round or the one before. Counts only, no wallet. Nothing stored is changed.
-- It may be run again, and it replaces the earlier version that counted anyone ever active.
BEGIN;
DO $guard$ BEGIN
 IF to_regclass('veinvite_multilevel_staging.member_facts_v2') IS NULL THEN RAISE EXCEPTION 'RANKINGS_NOT_INSTALLED'; END IF;
END; $guard$;

-- The same people and the same activity as the tables. An inviter who was never invited is not counted.
-- With this round alone the number would fall to 0 at every round start.
CREATE OR REPLACE FUNCTION public.multilevel_preview_totals_v2(p_network text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH window_now AS (
  SELECT round_id FROM veinvite_multilevel_staging.pool_windows_v2
  WHERE network=p_network AND opens<=statement_timestamp() AND closes>statement_timestamp()
 )
 SELECT jsonb_build_object('joined',count(m.wallet),'active',count(m.wallet) FILTER(
  WHERE m.current_active OR m.ever_active AND m.wallet IN(
   SELECT a.wallet FROM veinvite_multilevel_staging.verified_round_activity a
   WHERE a.network=p_network AND a.round_id=w.round_id-1 AND a.policy_version='multilevel-v1'
   UNION ALL
   SELECT a.wallet FROM veinvite_multilevel_staging.live_activity_v2 a
   WHERE a.network=p_network AND a.round_id=w.round_id-1 AND a.active)))
 FROM window_now w LEFT JOIN veinvite_multilevel_staging.member_facts_v2 m
  ON m.network=p_network AND m.round_id=w.round_id AND NOT m.blocked AND m.inviter IS NOT NULL
 HAVING veinvite_multilevel_staging.facts_ready_v2(p_network,(SELECT round_id FROM window_now));
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_totals_v2(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_totals_v2(text) TO service_role;
COMMIT;
