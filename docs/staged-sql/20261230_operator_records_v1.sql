-- VeInvite records: less useless logging, one status answer, a saved row a day, correct totals, news per try.
-- No reward, payment, sybil or mission rule changes, and no old record is deleted.
-- Runs as one piece and is safe to run twice.
begin;
set local lock_timeout = '8s';
set local statement_timeout = '60s';

-- 1. The change log skips an update that only says "looked at the chain again".
create or replace function public.log_invitation_lifecycle_change()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  bookkeeping constant text[] := array['updated_at', 'impact_last_synced_at', 'impact_last_synced_block'];
begin
  if tg_op = 'UPDATE' and to_jsonb(new) - bookkeeping = to_jsonb(old) - bookkeeping then
    return new;
  end if;
  insert into public.invitation_lifecycle_audit_log (
    invitation_id, operation, old_status, new_status, inviter_wallet, invitee_wallet, invite_code, old_record, new_record
  ) values (
    coalesce(new.id, old.id), tg_op,
    case when tg_op in ('UPDATE','DELETE') then old.status else null end,
    case when tg_op in ('INSERT','UPDATE') then new.status else null end,
    coalesce(new.inviter_wallet, old.inviter_wallet),
    coalesce(new.invitee_wallet, old.invitee_wallet),
    coalesce(new.invite_code, old.invite_code),
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) else null end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) else null end
  );
  return coalesce(new, old);
end;
$$;

-- 2. Completed counts leave out friends invalidated after payment. Everything else in these functions stays.
do $$
declare
  f record; source text; fixed text;
begin
  for f in select * from (values
    ('public.get_operator_cumulative_overview(text)',
     'i.status=''COMPLETED'' and i.apps_completed>=3',
     'not public.is_sybil_v2_referral_invalidated(i.invite_code,p_network) and i.status=''COMPLETED'' and i.apps_completed>=3'),
    ('public.get_operator_round_overview(text,bigint,timestamptz,timestamptz,bigint,bigint)',
     'i.status=''COMPLETED'' and i.apps_completed>=3',
     'not public.is_sybil_v2_referral_invalidated(i.invite_code,p_network) and i.status=''COMPLETED'' and i.apps_completed>=3'),
    ('public.get_operator_new_user_growth(text,bigint,integer)',
     'and i.sybil_status = ''CLEAR''',
     'and i.sybil_status = ''CLEAR'' and not public.is_sybil_v2_referral_invalidated(i.invite_code, p.network)')
  ) x(name, old_text, new_text) loop
    source := pg_get_functiondef(f.name::regprocedure);
    continue when position('is_sybil_v2_referral_invalidated' in source) > 0;
    fixed := replace(source, f.old_text, f.new_text);
    if length(fixed) - length(source) <> length(f.new_text) - length(f.old_text) then
      raise exception 'UNEXPECTED_FUNCTION %: nothing was changed', f.name;
    end if;
    execute fixed;
  end loop;
end $$;

-- 3. The current state of the app in one answer. Guide: docs/OPERATOR_QUICK_LOOKUP.md
create or replace function public.read_operator_status_v1()
returns jsonb language sql stable security definer set search_path to 'pg_catalog' as $status$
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
) AS status
$status$;

create table if not exists public.operator_status_daily (
  day date primary key,
  saved_at timestamptz not null default now(),
  status jsonb not null
);
alter table public.operator_status_daily enable row level security;

create or replace function public.save_operator_status_daily_v1()
returns boolean language plpgsql security definer set search_path to 'pg_catalog' as $$
begin
  insert into public.operator_status_daily(day, status)
  values ((now() at time zone 'Asia/Seoul')::date, public.read_operator_status_v1())
  on conflict (day) do nothing;
  return found;
end;
$$;

-- 4. A new try of the mission gets its own "3 apps done" and "VOT3 done" news.
create or replace function public.reopen_invite_progress_notices_v1()
returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $$
begin
  update public.invite_notification_state
  set highest_stage = 1, dapp_progress_acknowledged = 0, updated_at = now()
  where invite_code = new.invite_code and highest_stage <= 3
    and (highest_stage > 1 or dapp_progress_acknowledged > 0)
    and reward_ready_acknowledged_at is null;
  return null;
end;
$$;
create or replace trigger reopen_invite_progress_notices_v1
after insert on reward_admission_bridge.mission_retry_attempts_v1
for each row execute function public.reopen_invite_progress_notices_v1();

-- The same for tries that are open now, where the mark is from before the try began.
update public.invite_notification_state s
set highest_stage = 1, dapp_progress_acknowledged = 0, updated_at = now()
from reward_admission_bridge.mission_retry_attempts_v1 a
join public.invitations i on i.invite_code = a.invite_code and i.status = 'ACTIVATING'
where a.state = 'ACTIVE' and s.invite_code = a.invite_code and s.acknowledged_at < a.entered_at
  and s.highest_stage <= 3 and (s.highest_stage > 1 or s.dapp_progress_acknowledged > 0)
  and s.reward_ready_acknowledged_at is null;

do $$
declare
  name constant text := 'public.record_invite_notification_history(text,text,text,integer,timestamptz,text,integer,boolean,text)';
  old_text constant text := 'coalesce(p_dapp_progress::text, ''-'')';
  new_text constant text := 'coalesce(p_dapp_progress::text, ''-''),
    case when v_kind in (''DAPP_PROGRESS'',''VOT3_CONVERTED'') then (
      select ''try''||max(a.attempt_no) from reward_admission_bridge.mission_retry_attempts_v1 a
      where a.invite_code = v_invite_code and a.state = ''ACTIVE'') end';
  source text := pg_get_functiondef(name::regprocedure);
  fixed text := replace(source, old_text, new_text);
begin
  if position('mission_retry_attempts_v1' in source) = 0 then
    if length(fixed) - length(source) <> length(new_text) - length(old_text) then
      raise exception 'UNEXPECTED_FUNCTION %: nothing was changed', name;
    end if;
    execute fixed;
  end if;
end $$;

-- 5. Only the server can use the new parts.
revoke all on public.operator_status_daily from public, anon, authenticated, service_role;
grant select on public.operator_status_daily to service_role;
revoke all on function public.read_operator_status_v1(), public.save_operator_status_daily_v1(),
  public.reopen_invite_progress_notices_v1() from public, anon, authenticated, service_role;
grant execute on function public.read_operator_status_v1(), public.save_operator_status_daily_v1() to service_role;

-- 6. Notes on the columns that misled us.
comment on column public.invitations.apps_completed is 'First try only while the mission is open. Current try: read_mission_auto_reset_progress_v1.';
comment on column public.invitations.vot3_converted is 'First try only while the mission is open. Current try: read_mission_auto_reset_progress_v1.';
comment on column public.invitations.sybil_status is 'Stays CLEAR for friends found fake after payment: see sybil_v2_referral_invalidations (ACTIVE).';
comment on column public.invitations.status is 'Stays COMPLETED for friends found fake after payment: see sybil_v2_referral_invalidations (ACTIVE).';
comment on table public.operator_status_daily is 'One saved read_operator_status_v1 answer per day (Korea time), for comparing days.';

select public.save_operator_status_daily_v1();
commit;

select 'OK' as result, day, status #>> '{accepted_by_result,recognised}' as recognised,
  status #>> '{accepted_by_result,in_progress}' as in_progress,
  (select completed_referrals from public.get_operator_cumulative_overview('mainnet')) as completed_total
from public.operator_status_daily order by day desc limit 1;
