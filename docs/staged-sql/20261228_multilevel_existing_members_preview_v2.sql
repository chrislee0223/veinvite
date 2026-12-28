-- Two faults kept the rankings and the network numbers empty after the switch-on of 2026-12-28.
-- 1. The database refuses a DELETE without a condition on the app's connection, so every refresh failed.
-- 2. People who joined before the first five-level round were in no list the new rankings read.
-- Changes one function and one view. Writes no member, reward or payment row.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $fix$
DECLARE src text; old text:='DELETE FROM veinvite_multilevel_staging.facts_rounds_v2;';
BEGIN
 src:=pg_get_functiondef('veinvite_multilevel_staging.refresh_facts_v2()'::regprocedure);
 IF (length(src)-length(replace(src,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'UNEXPECTED_FUNCTION'; END IF;
 EXECUTE replace(src,old,'DELETE FROM veinvite_multilevel_staging.facts_rounds_v2 WHERE network IS NOT NULL;');
END $fix$;
CREATE OR REPLACE VIEW veinvite_multilevel_staging.member_source_v2 AS
 WITH ranked AS (
  SELECT 1 AS pick,j.network,j.wallet,j.inviter,j.round_id AS first_round,false AS blocked,j.id::text AS source
  FROM veinvite_multilevel_staging.live_joins_v2 j
  UNION ALL
  SELECT CASE WHEN m.inviter IS NULL THEN 4 ELSE 2 END,m.network,m.wallet,m.inviter,m.first_round,m.blocked,''
  FROM veinvite_multilevel_staging.members_v2 m
  UNION ALL
  -- Missions finished before the first five-level round keep their inviter and their round.
  SELECT 3,l.network,lower(i.invitee_wallet),lower(i.inviter_wallet),i.vote_round_id,
   veinvite_multilevel_staging.barred_v2(l.network,lower(i.invitee_wallet)),i.id::text
  FROM veinvite_multilevel_staging.launch_v2 l
  JOIN public.invitations i ON i.activation_network=l.network AND i.status='COMPLETED' AND i.vote_round_id<l.first_round
   AND (i.reward_status='PAID' OR EXISTS(SELECT FROM public.reward_recovery_settlements s
    WHERE s.network=l.network AND s.invite_code=i.invite_code AND s.settlement_kind='FULL_OFFSET'))
  WHERE i.invitee_wallet ~* '^0x[0-9a-f]{40}$' AND i.inviter_wallet ~* '^0x[0-9a-f]{40}$'
  UNION ALL
  -- Inviters who never joined through an invite themselves.
  SELECT 5,l.network,lower(i.inviter_wallet),NULL::text,l.first_round-1,
   veinvite_multilevel_staging.barred_v2(l.network,lower(i.inviter_wallet)),''
  FROM veinvite_multilevel_staging.launch_v2 l
  JOIN public.invitations i ON i.activation_network=l.network AND i.status='COMPLETED'
  WHERE i.inviter_wallet ~* '^0x[0-9a-f]{40}$' AND ((i.vote_round_id<l.first_round
    AND (i.reward_status='PAID' OR EXISTS(SELECT FROM public.reward_recovery_settlements s
     WHERE s.network=l.network AND s.invite_code=i.invite_code AND s.settlement_kind='FULL_OFFSET')))
   OR EXISTS(SELECT FROM veinvite_multilevel_staging.live_joins_v2 j WHERE j.id=i.id))
 ), person AS (
  SELECT DISTINCT ON (network,wallet) * FROM ranked ORDER BY network,wallet,pick,first_round,source
 ), earned AS (
  -- Rewards paid under the earlier policy, without X rewards. Read again at every refresh.
  SELECT l.network,r.wallet_address AS wallet,r.total_reward_wei AS amount
  FROM veinvite_multilevel_staging.launch_v2 l
  CROSS JOIN LATERAL public.get_lifetime_recognized_referral_ranking_v3_internal(l.network,NULL::bigint) r
 )
 SELECT p.network,p.wallet,p.inviter,p.first_round,p.blocked,
  (coalesce(m.legacy_base,0)+coalesce(e.amount,0))::numeric AS legacy_base,
  coalesce(m.country,q.country) AS country,
  CASE WHEN q.wallet IS NULL THEN m.chosen_language ELSE q.language END AS chosen_language
 FROM person p
 LEFT JOIN veinvite_multilevel_staging.members_v2 m ON m.network=p.network AND m.wallet=p.wallet
 LEFT JOIN veinvite_multilevel_staging.member_place_v2 q ON q.network=p.network AND q.wallet=p.wallet
 LEFT JOIN earned e ON e.network=p.network AND e.wallet=p.wallet;
COMMIT;
