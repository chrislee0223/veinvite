-- Isolated PostgreSQL only. Synthetic invitation IDs, networks and event data.
-- Exercise the actual monitoring migration with the production projection
-- function body captured read-only on 2026-12-04. No live DB credentials.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema reward_admission_bridge;
create table public.invitations (
  id bigint generated always as identity primary key,
  invite_code text not null unique,
  activation_network text not null,
  invitee_wallet text,
  activation_block bigint,
  eligibility_check_id bigint,
  status text not null,
  reward_status text not null,
  activated_at timestamptz,
  apps_completed integer,
  apps_completed_at timestamptz,
  identity_link_checked_at timestamptz,
  vote_completed boolean,
  vote_completed_at timestamptz
);
create table public.sybil_v2_referral_assessments (
  invite_code text not null,
  network text not null,
  source text,
  assessed_at timestamptz,
  completed_checks jsonb,
  evidence_summary jsonb,
  primary key(invite_code,network)
);
create table public.operator_monitor_snapshots (
  id bigint generated always as identity primary key,
  network text not null,
  metrics jsonb,
  alerts jsonb,
  alert_count integer,
  severity text
);
create table reward_admission_bridge.mission_retry_attempts_v1 (
  id bigint generated always as identity primary key,
  invitation_id bigint not null references public.invitations(id),
  invite_code text not null,
  network text not null,
  state text not null,
  attempt_no integer not null,
  dapp_round_id bigint not null,
  vote_round_id bigint not null,
  attempt_start_block bigint not null,
  round_end_block bigint not null,
  vote_window_start_block bigint,
  vote_window_end_block bigint,
  proof_finalized_through_block bigint
);
create table reward_admission_bridge.mission_retry_attempt_events_v1 (
  id bigint generated always as identity primary key,
  attempt_id bigint not null references reward_admission_bridge.mission_retry_attempts_v1(id),
  event_type text not null,
  app_id text,
  block_number bigint not null,
  block_timestamp timestamptz not null,
  tx_index integer,
  clause_index integer,
  amount_wei text,
  tx_id text
);
create table public.vebetter_round_allocations (
  id bigint generated always as identity primary key,
  network text not null,
  app_id text not null,
  vebetter_round_id bigint not null
);
create function public.sybil_v2_enforcement_enabled()
returns boolean language sql stable as $$
  select coalesce(nullif(current_setting('veinvite.fixture_enabled',true),''),'true')::boolean;
$$;

-- Actual deployed read-only projection; all tables above are disposable fixtures.
CREATE OR REPLACE FUNCTION public.read_mission_auto_reset_progress_v1(p_network text, p_invite_codes text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'inviteCode',a.invite_code,'attemptNo',a.attempt_no,
    'dappRoundId',a.dapp_round_id,'voteRoundId',a.vote_round_id,
    'attemptStartBlock',a.attempt_start_block,
    'dappEndBlock',a.round_end_block,
    'voteStartBlock',a.vote_window_start_block,
    'voteEndBlock',a.vote_window_end_block,
    'finalizedThroughBlock',a.proof_finalized_through_block,
    'appsCompleted',coalesce(d.apps,0),
    'appIds',coalesce(d.app_ids,'[]'::jsonb),
    'appsCompletedAt',case when d.apps=3 then d.last_at end,
    'appsCompletedBlock',case when d.apps=3 then d.last_block end,
    'vot3Converted',cv.id IS NOT NULL,
    'conversionAmountWei',cv.amount_wei,'conversionTxId',cv.tx_id,
    'conversionBlock',cv.block_number,'conversionAt',cv.block_timestamp,
    'voteObserved',v.id IS NOT NULL,
    'voteCompleted',v.id IS NOT NULL AND d.apps=3 AND cv.id IS NOT NULL,
    'voteBlock',v.block_number,'voteAt',v.block_timestamp,
    -- Informational funding target, not a reservation or eligibility grant.
    'completionRoundId',case when v.id IS NOT NULL AND d.apps=3 AND cv.id IS NOT NULL
       then a.vote_round_id end,
    'fundingAllocationReceiptId',case when v.id IS NOT NULL AND d.apps=3 AND cv.id IS NOT NULL
       then funding.id::text end
  ) ORDER BY a.invite_code),'[]'::jsonb)
  FROM reward_admission_bridge.mission_retry_attempts_v1 a
  JOIN public.invitations i ON i.id=a.invitation_id
    AND i.invite_code=a.invite_code AND i.activation_network=a.network
  LEFT JOIN LATERAL (
    SELECT count(*)::integer apps,jsonb_agg(e.app_id ORDER BY e.block_number,e.tx_index,e.clause_index) app_ids,
      max(e.block_number) last_block,max(e.block_timestamp) last_at
    FROM (SELECT * FROM reward_admission_bridge.mission_retry_attempt_events_v1 e
      WHERE e.attempt_id=a.id AND e.event_type='DAPP_REWARD'
      ORDER BY e.block_number,e.tx_index,e.clause_index LIMIT 3) e
  ) d ON true
  LEFT JOIN reward_admission_bridge.mission_retry_attempt_events_v1 cv
    ON cv.attempt_id=a.id AND cv.event_type='VOT3_CONVERSION'
  LEFT JOIN reward_admission_bridge.mission_retry_attempt_events_v1 v
    ON v.attempt_id=a.id AND v.event_type='ALLOCATION_VOTE'
  LEFT JOIN LATERAL (
    SELECT f.id FROM public.vebetter_round_allocations f
    WHERE f.network=a.network
      AND f.app_id='0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e'
      AND f.vebetter_round_id=a.vote_round_id-1
    ORDER BY f.id DESC LIMIT 1
  ) funding ON true
  WHERE a.state='ACTIVE' AND a.network=p_network
    AND cardinality(p_invite_codes) BETWEEN 1 AND 100
    AND a.invite_code=ANY(p_invite_codes);
$function$;

create table public.stage_fixture_cases (
  name text primary key,
  original_apps integer,
  retry_apps integer,
  retry_no integer,
  assessed_retry_no integer,
  assessment_age_min integer,
  retry_third_age_min integer,
  has_behavior boolean,
  source text,
  status text,
  reward_status text,
  expected_third integer,
  expected_activation integer default 0,
  expected_identity integer default 0,
  expected_vote integer default 0,
  expected_invalid_finality integer default 0
);
insert into public.stage_fixture_cases
(name,original_apps,retry_apps,retry_no,assessed_retry_no,assessment_age_min,retry_third_age_min,has_behavior,source,status,reward_status,expected_third)
values
('reset_zero',3,0,1,1,20,15,false,'SYSTEM','ACTIVATING','PENDING',0),
('reset_one',3,1,1,1,20,15,false,'SYSTEM','ACTIVATING','PENDING',0),
('reset_two',3,2,1,1,20,15,false,'SYSTEM','ACTIVATING','PENDING',0),
('retry_due',0,3,1,1,20,15,false,'SYSTEM','ACTIVATING','PENDING',1),
('wrong_attempt',3,3,2,1,1,15,true,'SYSTEM','ACTIVATING','PENDING',1),
('missing_attempt',3,3,2,null,1,15,true,'SYSTEM','ACTIVATING','PENDING',1),
('fresh_retry',3,3,2,2,1,15,true,'SYSTEM','ACTIVATING','PENDING',0),
('fresh_timestamp_wrong',0,3,2,2,20,15,true,'SYSTEM','ACTIVATING','PENDING',1),
('recent_retry',0,3,1,1,20,2,false,'SYSTEM','ACTIVATING','PENDING',0),
('original_due',3,null,null,null,1,null,false,'SYSTEM','ACTIVATING','PENDING',1),
('original_fresh',3,null,null,null,1,null,true,'SYSTEM','ACTIVATING','PENDING',0),
('original_incomplete',2,null,null,null,1,null,false,'SYSTEM','ACTIVATING','PENDING',0),
('operator_verdict',3,3,1,1,20,15,false,'OPERATOR','UNDER_REVIEW','PENDING',0),
('paid_old',3,0,1,1,20,15,false,'SYSTEM','COMPLETED','PAID',0),
('cancelled_old',3,0,1,1,20,15,false,'SYSTEM','CANCELLED','FORFEITED',0),
('no_assessment',0,3,1,null,null,15,false,'SYSTEM','ACTIVATING','PENDING',1),
('identity_due',0,null,null,null,20,null,false,'SYSTEM','ACTIVATING','PENDING',0),
('vote_due',3,null,null,null,20,null,true,'SYSTEM','COMPLETED','ELIGIBLE',0),
('invalid_finality',0,null,null,null,20,null,false,'SYSTEM','ACTIVATING','PENDING',0),
('network_join',3,null,null,null,1,null,true,'SYSTEM','ACTIVATING','PENDING',0);
update public.stage_fixture_cases set expected_activation=1 where name='no_assessment';
update public.stage_fixture_cases set expected_identity=1 where name='identity_due';
update public.stage_fixture_cases set expected_vote=1 where name='vote_due';
update public.stage_fixture_cases set expected_invalid_finality=1 where name='invalid_finality';

insert into public.invitations
(invite_code,activation_network,invitee_wallet,activation_block,eligibility_check_id,status,reward_status,activated_at,apps_completed,apps_completed_at,identity_link_checked_at,vote_completed,vote_completed_at)
select name,name,'synthetic-wallet',100,1,status,reward_status,
  now()-interval '1 day',original_apps,
  case when original_apps=3 then now()-interval '2 hours' end,
  case when name='identity_due' then now()-interval '10 minutes' end,
  name='vote_due',case when name='vote_due' then now()-interval '10 minutes' end
from public.stage_fixture_cases;
insert into public.sybil_v2_referral_assessments
(invite_code,network,source,assessed_at,completed_checks,evidence_summary)
select name,name,source,now()-make_interval(mins=>assessment_age_min),
  case when name='invalid_finality' then '["CHAIN_FINALITY"]'::jsonb
       when has_behavior then '["MISSION_BEHAVIOR"]'::jsonb else '[]'::jsonb end,
  case when assessed_retry_no is null then '{}'::jsonb
       else jsonb_build_object('missionRetryAttemptNo',assessed_retry_no) end
from public.stage_fixture_cases where assessment_age_min is not null;
-- A same-code assessment for another network must not alter the main row.
insert into public.sybil_v2_referral_assessments
values('network_join','other-network','SYSTEM',now()-interval '3 hours','[]','{}');
insert into reward_admission_bridge.mission_retry_attempts_v1
(invitation_id,invite_code,network,state,attempt_no,dapp_round_id,vote_round_id,attempt_start_block,round_end_block,vote_window_start_block,vote_window_end_block,proof_finalized_through_block)
select i.id,i.invite_code,i.activation_network,'ACTIVE',c.retry_no,127,128,1000,2000,2001,3000,2500
from public.invitations i join public.stage_fixture_cases c on c.name=i.invite_code
where c.retry_apps is not null;
insert into reward_admission_bridge.mission_retry_attempt_events_v1
(attempt_id,event_type,app_id,block_number,block_timestamp,tx_index,clause_index)
select a.id,'DAPP_REWARD','0x'||lpad(n::text,64,'0'),1000+n,
  now()-make_interval(mins=>c.retry_third_age_min+3-n),0,0
from reward_admission_bridge.mission_retry_attempts_v1 a
join public.stage_fixture_cases c on c.name=a.invite_code
cross join lateral generate_series(1,c.retry_apps) n;
-- Confirm exact original trigger misclassifies the dormant retry before applying the fix.
\ir ../../supabase/migrations/20260930102000_add_sybil_stage_freshness_monitoring.sql
insert into public.operator_monitor_snapshots(network,metrics,alerts) values('reset_zero','{}','[]');
do $$
begin
  if (select (metrics->'sybilV2StageFreshness'->>'thirdAppAssessmentOver5m')::integer
      from public.operator_monitor_snapshots where network='reset_zero') is distinct from 1 then
    raise exception 'baseline must reproduce false stale alert';
  end if;
end $$;
truncate public.operator_monitor_snapshots;
\ir ../../docs/staged-sql/sybil_current_mission_stage_freshness_v1.sql

insert into public.operator_monitor_snapshots(network,metrics,alerts)
select name,jsonb_build_object('untouched',true),'[]'::jsonb
from public.stage_fixture_cases;
do $$
declare
  actual record;
begin
  for actual in
    select c.*,s.metrics,s.alert_count,s.severity,s.alerts
    from public.stage_fixture_cases c join public.operator_monitor_snapshots s on s.network=c.name
  loop
    if (actual.metrics->'sybilV2StageFreshness'->>'thirdAppAssessmentOver5m')::int is distinct from actual.expected_third
    or (actual.metrics->'sybilV2StageFreshness'->>'activationAssessmentOver5m')::int is distinct from actual.expected_activation
    or (actual.metrics->'sybilV2StageFreshness'->>'identityAssessmentOver5m')::int is distinct from actual.expected_identity
    or (actual.metrics->'sybilV2StageFreshness'->>'voteAssessmentOver5m')::int is distinct from actual.expected_vote
    or (actual.metrics->'sybilV2StageFreshness'->>'invalidPreVoteFinality')::int is distinct from actual.expected_invalid_finality
    or actual.metrics->>'untouched' is distinct from 'true'
    or actual.alert_count is distinct from actual.expected_third+actual.expected_activation+actual.expected_identity+actual.expected_vote+actual.expected_invalid_finality
    or actual.severity is distinct from (case when actual.alert_count>0 then 'WARNING' else 'NORMAL' end)
    then
      raise exception 'stage fixture %: wrong metrics %',actual.name,actual.metrics;
    end if;
  end loop;
  if (select count(*) from public.operator_monitor_snapshots) <> (select count(*) from public.stage_fixture_cases) then
    raise exception 'fixture count mismatch';
  end if;
  if has_function_privilege('anon','public.enrich_operator_monitor_snapshot_sybil_v2_stage_freshness()','EXECUTE')
     or has_function_privilege('authenticated','public.enrich_operator_monitor_snapshot_sybil_v2_stage_freshness()','EXECUTE')
  then raise exception 'trigger function grants widened'; end if;
end $$;

-- Preserve existing CRITICAL alarms and the disabled enforcement behavior.
insert into public.operator_monitor_snapshots(network,metrics,alerts)
values('reset_zero','{}','[{"severity":"CRITICAL","code":"FIXTURE_EXISTING"}]');
do $$
begin
  if not exists(select 1 from public.operator_monitor_snapshots where network='reset_zero' and severity='CRITICAL' and alert_count=1) then
    raise exception 'existing critical alert not preserved';
  end if;
end $$;
set veinvite.fixture_enabled='false';
insert into public.operator_monitor_snapshots(network,metrics,alerts,alert_count,severity)
values('original_due','{"untouched":true}','[]',0,'NORMAL');
do $$
begin
  if not exists(select 1 from public.operator_monitor_snapshots where network='original_due' and metrics='{"untouched":true}'::jsonb and alert_count=0) then
    raise exception 'disabled enforcement behavior changed';
  end if;
end $$;
select 'current mission watchdog SQL fixtures passed' as result;
