-- Which friends of one person are taking part in the round that is running now, and how many of each friend's
-- own friends are. Only for drawing the network. Read only: nothing stored is changed. It may be run again.
BEGIN;
DO $guard$ BEGIN
 IF to_regclass('veinvite_multilevel_staging.member_facts_v2') IS NULL THEN RAISE EXCEPTION 'RANKINGS_NOT_INSTALLED'; END IF;
END; $guard$;

-- "live" is a friend with a counted activity in this round, or one who only joined in this round: their own
-- activity counts from the next round on, so they are never shown as inactive before that.
CREATE OR REPLACE FUNCTION public.multilevel_preview_friends_v2(p_network text,p_wallet text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH window_now AS (
  SELECT round_id FROM veinvite_multilevel_staging.pool_windows_v2
  WHERE network=p_network AND opens<=statement_timestamp() AND closes>statement_timestamp()
 ), people AS (
  SELECT m.wallet,m.inviter,NOT m.blocked AND (m.current_active OR m.first_round=m.round_id) AS live
  FROM window_now w JOIN veinvite_multilevel_staging.member_facts_v2 m ON m.network=p_network AND m.round_id=w.round_id
 ), friends AS (
  SELECT f.wallet,f.live,(SELECT count(*) FROM people k WHERE k.inviter=f.wallet AND k.live) AS friends_live
  FROM people f WHERE f.inviter=lower(p_wallet)
 )
 SELECT jsonb_build_object('round',w.round_id,'friends',
  coalesce((SELECT jsonb_object_agg(f.wallet,jsonb_build_object('live',f.live,'friendsLive',f.friends_live)) FROM friends f),'{}'::jsonb))
 FROM window_now w WHERE veinvite_multilevel_staging.facts_ready_v2(p_network,w.round_id);
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_friends_v2(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_friends_v2(text,text) TO service_role;
COMMIT;
