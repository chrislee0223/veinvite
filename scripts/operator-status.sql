-- VeInvite operator status: one read-only query, one compact JSON row.
-- Run on Production (upfjvkidaqtnbmmnhupz). Guide: docs/OPERATOR_QUICK_LOOKUP.md
-- Active operator/test wallets (analytics_excluded_wallets) are left out everywhere.
WITH excluded AS MATERIALIZED (
  SELECT lower(wallet_address) AS wallet FROM public.analytics_excluded_wallets WHERE active
), fast AS MATERIALIZED (
  SELECT public.read_operator_fast_status() AS s
), current_round AS MATERIALIZED (
  SELECT round_id, closes FROM veinvite_five_level.pool_windows_v2
  WHERE network = 'mainnet' AND opens <= now() AND closes > now()
), accepted AS MATERIALIZED (
  SELECT p.invite_code, i.sybil_status, i.apps_completed, i.vot3_converted, i.vote_completed,
    i.created_at, i.activated_at,
    CASE
      WHEN EXISTS (SELECT 1 FROM public.sybil_v2_referral_invalidations v
        WHERE v.invite_code = i.invite_code AND v.status = 'ACTIVE') THEN 'fake_found_after_payment'
      WHEN i.status = 'COMPLETED' AND i.reward_status IN ('ELIGIBLE', 'PAID') THEN 'recognised'
      WHEN i.status = 'CANCELLED' AND i.sybil_status = 'BLOCKED' THEN 'fake_blocked_before_payment'
      WHEN i.status IN ('ACTIVATING', 'UNDER_REVIEW') THEN 'in_progress'
      ELSE 'ended_other'
    END AS result
  FROM public.operator_fast_invitations p
  JOIN public.invitations i ON i.id = p.invitation_id
  WHERE p.is_valid_participant
    AND NOT EXISTS (SELECT 1 FROM excluded x WHERE x.wallet IN (p.inviter_wallet, p.invitee_wallet))
), retry AS MATERIALIZED (
  -- A restarted mission has its own progress; the old numbers on invitations are then stale.
  SELECT p.value->>'inviteCode' AS invite_code, p.value AS v
  FROM (SELECT array_agg(invite_code) AS codes
        FROM (SELECT invite_code, (row_number() OVER (ORDER BY invite_code) - 1) / 100 AS batch
              FROM accepted WHERE result = 'in_progress') q GROUP BY batch) b
  CROSS JOIN LATERAL jsonb_array_elements(public.read_mission_auto_reset_progress_v1('mainnet', b.codes)) p(value)
), steps AS MATERIALIZED (
  SELECT a.invite_code, a.apps_completed AS first_try_apps, r.v IS NOT NULL AS restarted,
    CASE WHEN r.v IS NULL THEN a.apps_completed ELSE (r.v->>'appsCompleted')::int END AS apps,
    CASE WHEN r.v IS NULL THEN a.vot3_converted ELSE (r.v->>'vot3Converted')::boolean END AS vot3,
    CASE WHEN r.v IS NULL THEN a.vote_completed
      ELSE coalesce((r.v->>'voteObserved')::boolean, (r.v->>'voteCompleted')::boolean) END AS voted,
    public.read_invitation_mission_retry_state_v1(a.invite_code, 'mainnet') AS m
  FROM accepted a LEFT JOIN retry r USING (invite_code)
  WHERE a.result = 'in_progress'
), facts AS MATERIALIZED (
  SELECT m.* FROM veinvite_five_level.member_facts_v2 m JOIN current_round c USING (round_id)
  WHERE m.network = 'mainnet' AND NOT m.blocked
), visits AS (
  SELECT usage_date, unique_visitors AS visitors, wallet_connected_visitors AS with_wallet
  FROM public.read_app_usage_daily_summary(((now() AT TIME ZONE 'Asia/Seoul')::date - 7), (now() AT TIME ZONE 'Asia/Seoul')::date)
)
SELECT jsonb_build_object(
  'checked_kst', to_char(now() AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
  'round', (SELECT jsonb_build_object('id', round_id,
     'ends_kst', to_char(closes AT TIME ZONE 'Asia/Seoul', 'MM-DD HH24:MI')) FROM current_round),
  'numbers_check', (SELECT jsonb_build_object('ok', matches,
     'at_kst', to_char(checked_at AT TIME ZONE 'Asia/Seoul', 'MM-DD HH24:MI'))
     FROM public.operator_fast_reconciliation_log ORDER BY id DESC LIMIT 1),
  'wallets_logged_in', (SELECT jsonb_build_object('ever', s #> '{users,authenticatedWalletsEver}',
     'today', s #> '{users,authenticatedWalletsToday}') FROM fast),
  'invitations', (SELECT jsonb_build_object('created', s #> '{users,invitationsTotal}',
     'waiting_for_friend', s #> '{users,pendingAcceptance}',
     'friend_not_eligible', s #> '{users,ineligibleRejections}',
     'withdrawn', s #> '{users,cancelledByInviter}',
     'accepted', s #> '{users,validParticipants}') FROM fast),
  'accepted_by_result', (SELECT jsonb_object_agg(result, n) FROM (SELECT result, count(*) n FROM accepted GROUP BY 1) q),
  'accepted_last_7_days', (SELECT count(*) FROM accepted WHERE activated_at > now() - interval '7 days'),
  'in_progress', (SELECT jsonb_build_object(
     'apps_0', count(*) FILTER (WHERE apps = 0), 'apps_1', count(*) FILTER (WHERE apps = 1),
     'apps_2', count(*) FILTER (WHERE apps = 2),
     'apps_done_no_vot3', count(*) FILTER (WHERE apps >= 3 AND NOT vot3),
     'vot3_done_no_vote', count(*) FILTER (WHERE apps >= 3 AND vot3 AND NOT voted),
     'voted_being_checked', count(*) FILTER (WHERE apps >= 3 AND vot3 AND voted),
     'unknown', count(*) FILTER (WHERE apps IS NULL),
     'restarted', count(*) FILTER (WHERE restarted),
     'started_an_app_before_restart', count(*) FILTER (WHERE restarted AND apps = 0 AND first_try_apps > 0)) FROM steps),
  'in_progress_window', (SELECT jsonb_object_agg(w, n) FROM (SELECT coalesce(m->>'state','NONE') w, count(*) n FROM steps GROUP BY 1) q),
  'recognised_friends', (SELECT jsonb_build_object('joined', count(*), 'active_this_round', count(*) FILTER (WHERE current_active))
     FROM facts WHERE inviter IS NOT NULL),
  'sybil', (SELECT jsonb_build_object(
     'on_hold', count(*) FILTER (WHERE state = 'HOLD'), 'restricted', count(*) FILTER (WHERE state = 'RESTRICTED'))
     FROM public.sybil_v2_referral_assessments WHERE network = 'mainnet'),
  'rewards_paid', (SELECT jsonb_build_object('payments', count(*), 'b3tr', round(sum(amount_wei::numeric) / 1e18, 2),
     'last_kst', to_char(max(paid_at) AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'))
     FROM public.reward_receipts WHERE network = 'mainnet'),
  'visitors_by_day', (SELECT jsonb_object_agg(to_char(usage_date, 'MM-DD'), jsonb_build_array(visitors, with_wallet)) FROM visits),
  'latest_monitor', (SELECT jsonb_build_object('severity', severity, 'alerts', alert_count,
     'at_kst', to_char(captured_at AT TIME ZONE 'Asia/Seoul', 'MM-DD HH24:MI'))
     FROM public.operator_monitor_snapshots WHERE network = 'mainnet' ORDER BY id DESC LIMIT 1),
  'database_mb', round(pg_database_size(current_database()) / 1048576.0)
) AS status;
