-- Compare the facts supplied to the reviewer, independent of scan time, order
-- or analyzer. No approval, historical payout or restriction is rewritten.
set local lock_timeout = '3s';

create or replace view public.sybil_v218_funding_sources with (security_invoker=true) as
with snapshots as (
  select distinct on (i.invite_code) i.invite_code, lower(i.invitee_wallet) wallet,
    lower(i.inviter_wallet) parent, i.vot3_converted_block converted,
    i.vote_completed_block voted, e.created_at, e.evidence
  from public.invitations i join public.sybil_v2_evidence_records e
    on e.invite_code=i.invite_code and e.network=i.activation_network
    and e.subject_wallet=lower(i.invitee_wallet)
  where i.activation_network='mainnet' and i.vote_completed
    and e.signal_code in ('POST_VOTE_FUNDING_OBSERVATION_COMPLETE','V218_FUNDING_COMPLETE')
    and e.evidence->>'sourcesTruncated'='false'
    and e.evidence->>'fromBlock'=i.activation_block::text
    and coalesce(e.evidence->>'voteBlock',e.evidence->>'throughBlock')=i.vote_completed_block::text
    and (e.evidence->>'throughBlock')::bigint>=i.vote_completed_block
    and jsonb_array_length(e.evidence->'sources')=(e.evidence->>'sourceCount')::int
  order by i.invite_code,(e.evidence->>'throughBlock')::bigint desc,e.created_at desc,e.id desc
)
select s.invite_code,s.wallet,s.parent,s.converted,s.voted,s.created_at,
  x->>'sender' funder, bool_or(x->>'asset'='B3TR') b3tr, bool_or(x->>'asset'='VTHO') vtho,
  encode(sha256(convert_to(jsonb_agg(x order by x->>'asset',x)::text,'UTF8')), 'hex') transfer_key
from snapshots s left join lateral jsonb_array_elements(s.evidence->'sources') x
  on x->>'sender' ~ '^0x[0-9a-f]{40}$' and x->>'sender'<>s.wallet
  and (x->>'totalAmountWei')::numeric>0
  and not exists (select from public.sybil_v2_cluster_hub_allowlist a
    where a.network='mainnet' and lower(a.wallet_address)=x->>'sender')
group by s.invite_code,s.wallet,s.parent,s.converted,s.voted,s.created_at,x->>'sender';
revoke all on public.sybil_v218_funding_sources from public,anon,authenticated;
grant select on public.sybil_v218_funding_sources to service_role;

create or replace function public.sybil_v218_funding_check(p_code text) returns jsonb
language sql stable security invoker set search_path=pg_catalog,public as $$
  with f as materialized (select * from public.sybil_v218_funding_sources),
  peers as (
    select a.funder, a.b3tr,a.vtho,
      jsonb_agg(distinct encode(sha256(convert_to(jsonb_build_array(
        b.wallet,b.parent,b.converted,b.voted,b.transfer_key)::text,'UTF8')),'hex'))
        filter(where b.vtho) support,
      count(distinct b.wallet) filter(where b.b3tr and b.vtho) dual_count,
      count(distinct b.wallet) filter(where b.vtho) gas_count,
      count(distinct b.parent) filter(where b.vtho) parents,
      count(distinct b.wallet) filter(where b.vtho and abs(b.converted-a.converted)<=90) close_conversions,
      count(distinct b.wallet) filter(where b.vtho and abs(b.voted-a.voted)<=90) close_votes
    from f a join f b using(funder)
    where a.invite_code=p_code and a.vtho
    group by a.funder,a.b3tr,a.vtho
  ), matches as (
    select * from peers where (b3tr and dual_count>=3)
      or (gas_count>=3 and parents>=2 and greatest(close_conversions,close_votes)>=3)
  ), approved as (
    select a.evidence_summary->'finalizedFunding'->'matches' prior
    from public.sybil_v2_referral_assessments a
    where a.invite_code=p_code and a.network='mainnet' and a.source='OPERATOR'
      and a.state='CLEAR' and a.completed_checks ? 'FINALIZED_FUNDING'
  )
  select jsonb_build_object('ready',exists(select from f where invite_code=p_code),
    'reviewed',exists(select from approved a where jsonb_typeof(a.prior)='array'
      and not exists(select from matches m where not (a.prior @> jsonb_build_array(
        jsonb_build_object('funder',m.funder,'support',m.support))))),
    'hold',exists(select from matches),
    'matches',coalesce((select jsonb_agg(to_jsonb(m) order by m.funder) from matches m),'[]'::jsonb))
$$;
revoke all on function public.sybil_v218_funding_check(text) from public,anon,authenticated;
grant execute on function public.sybil_v218_funding_check(text) to service_role;

-- Re-read on queue transitions. Do not enqueue on stale system clearance.
-- A manual CLEAR remains authoritative for the specific evidence it resolved.
create or replace function public.guard_sybil_v218_funding() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.sybil_v2_referral_assessments%rowtype; result jsonb;
begin
  if new.network<>'mainnet' or new.status not in ('AWAITING_CLAIM','QUEUED','ASSIGNED')
    or new.sybil_clearance_id is null or not public.sybil_v2_enforcement_enabled() then return new; end if;
  select * into a from public.sybil_v2_referral_assessments
    where network='mainnet' and invite_code=new.invite_code;
  if a.policy_version='sybil-v2.18' then
    result:=public.sybil_v218_funding_check(new.invite_code);
    if result->>'ready' is distinct from 'true' or
      (result->>'hold'='true' and result->>'reviewed' is distinct from 'true')
      then raise exception 'SYBIL_V218_REASSESSMENT_REQUIRED'; end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_sybil_v218_funding() from public,anon,authenticated;

-- The network watermark schedules SYSTEM checks. It is not evidence against
-- a manually cleared referral. Keep matching history, linked peers, identity,
-- mission progress and adverse wallet observations in the assessment path.
create or replace function public.sybil_v218_operator_changes(p_code text) returns boolean
language sql stable security invoker set search_path=pg_catalog,public as $$
 with subject as (
   select i.invite_code, lower(i.invitee_wallet) wallet, lower(i.inviter_wallet) parent,
     a.updated_at decided, i.identity_link_status identity_status,
     i.identity_link_checked_at identity_at, a.completed_checks
   from public.invitations i join public.sybil_v2_referral_assessments a
     on i.invite_code=a.invite_code and i.activation_network=a.network
   where a.network='mainnet' and a.source='OPERATOR' and a.state='CLEAR' and a.invite_code=p_code
 ), links as (
   select e.related_wallet wallet from public.sybil_v2_evidence_records e
    where e.network='mainnet' and e.invite_code=p_code and e.related_wallet is not null
      and e.signal_code not in ('POST_VOTE_B3TR_FUNDER_OBSERVED','POST_VOTE_VTHO_FUNDER_OBSERVED')
   union select destination_wallet from public.sybil_v2_preactivation_b3tr_outflows
    where network='mainnet' and invite_code=p_code
 ), funding as materialized (select public.sybil_v218_funding_check(p_code) result)
 select exists(select from subject s cross join funding f where
   not coalesce(s.completed_checks ? 'FINALIZED_FUNDING',false)
   or f.result->>'ready' is distinct from 'true'
   or (f.result->>'hold'='true' and f.result->>'reviewed' is distinct from 'true')
   or (s.identity_at>s.decided and s.identity_status in ('LINKED_EXISTING','REVIEW'))
   or exists(select from public.sybil_v2_evidence_records e
      where e.network='mainnet' and e.created_at>s.decided and
       ((e.strength in ('MEDIUM','HIGH') and e.score>0 and
         (e.invite_code=p_code or e.related_wallet=s.wallet or e.subject_wallet=s.wallet))
        or (e.signal_code in ('FIRST_VET_FUNDER','FIRST_VTHO_FUNDER',
          'RECENT_PREACTIVATION_VET_FUNDER','RECENT_PREACTIVATION_VTHO_FUNDER',
          'RECENT_PREACTIVATION_B3TR_FUNDER') and
          (e.invite_code=p_code or e.related_wallet in (select wallet from links)))))
   or exists(select from public.sybil_v2_historical_reward_events h
     where h.network='mainnet' and h.created_at>s.decided and
      (h.wallet_address=s.wallet or exists(select from public.sybil_v2_historical_reward_events own
       where own.network=h.network and own.wallet_address=s.wallet and own.app_id=h.app_id
         and abs(own.block_number-h.block_number)<=30)))
   or exists(select from public.sybil_v2_preactivation_b3tr_outflows o
     where o.network='mainnet' and o.created_at>s.decided
       and (o.wallet_address=s.wallet or o.destination_wallet=s.wallet
         or o.destination_wallet in (select wallet from links)))
   or exists(select from public.invite_impact_events e join public.invitations peer
       on peer.invite_code=e.invite_code and peer.activation_network=e.network
     where e.network='mainnet' and e.detected_at>s.decided
       and (e.invite_code=p_code or lower(peer.inviter_wallet)=s.parent
         or exists(select from public.invite_impact_events own where own.network=e.network
           and own.invite_code=p_code and own.app_id=e.app_id and abs(own.block_number-e.block_number)<=30)))
 )
$$;
revoke all on function public.sybil_v218_operator_changes(text) from public,anon,authenticated;
grant execute on function public.sybil_v218_operator_changes(text) to service_role;

create or replace view public.operator_sybil_v2_assessment_candidates with (security_invoker=true) as
with newest_network_evidence as (
 select network,max(observed_at) newest_evidence_at from (
  select network,created_at observed_at from public.sybil_v2_evidence_records
  union all select network,created_at from public.sybil_v2_historical_reward_events
  union all select network,created_at from public.sybil_v2_preactivation_b3tr_outflows
  union all select network,detected_at from public.invite_impact_events where detected_at is not null
 ) e group by network
)
select i.invite_code,i.activation_network network,i.reward_eligible_at,a.state assessment_state,
 a.revision assessment_revision,a.source assessment_source,c.id current_clearance_id,
 coalesce(a.updated_at,i.reward_eligible_at,i.updated_at) priority_at,
 greatest(coalesce(n.newest_evidence_at,'-infinity'::timestamptz),
          coalesce(i.identity_link_checked_at,'-infinity'::timestamptz)) newest_relevant_evidence_at
from public.invitations i
left join public.sybil_v2_referral_assessments a on a.invite_code=i.invite_code
left join public.sybil_v2_reward_clearances c on c.invite_code=i.invite_code
 and c.assessment_revision=a.revision and c.verdict=a.state
left join newest_network_evidence n on n.network=i.activation_network
where i.status='COMPLETED' and i.reward_status='ELIGIBLE' and i.reward_eligible_at is not null
 and coalesce(a.state,'') not in ('HOLD','RESTRICTED')
 and not exists(select from public.reward_queue_entries q where q.invite_code=i.invite_code and q.status='ASSIGNED')
 and (c.id is null or a.updated_at is null or case
   when i.activation_network='mainnet' and a.source='OPERATOR' and a.state='CLEAR'
     then public.sybil_v218_operator_changes(i.invite_code)
   else greatest(coalesce(n.newest_evidence_at,'-infinity'::timestamptz),
          coalesce(i.identity_link_checked_at,'-infinity'::timestamptz))>a.updated_at end);
revoke all on public.operator_sybil_v2_assessment_candidates from public,anon,authenticated;
grant select on public.operator_sybil_v2_assessment_candidates to service_role;


-- Dismissals and automatic actions for a referral share the original lock.
-- A dismissal of a different transaction or of the inviter cannot veto
-- a new independently proven invitee transaction. Appeals still take priority.
create or replace function public.lock_sybil_v218_review_decision() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('veinvite_historical_referral_mainnet:'||new.invite_code,0));
  if exists(select from public.sybil_v2_referral_invalidations
            where network='mainnet' and invite_code=new.invite_code) then
    raise exception 'SYBIL_V218_USE_HISTORICAL_REVIEW';
  end if;
  return new;
end $$;
revoke all on function public.lock_sybil_v218_review_decision() from public,anon,authenticated;
create trigger lock_sybil_v218_review_decision before insert on public.sybil_v218_review_decisions
for each row execute function public.lock_sybil_v218_review_decision();

create or replace function public.apply_sybil_v218_return(p_code text) returns text
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare i public.invitations%rowtype; f record; v_id public.sybil_v2_referral_invalidations.id%type;
  stamp timestamptz:=clock_timestamp(); v_key text:='system-v218:'||p_code;
  codes jsonb:='["V218_DIRECT_RETURN"]'; proof jsonb;
  reason text:='Verified B3TR and VTHO returns by three distinct funded invitees to the same participating wallet.';
begin
  if not public.sybil_v2_enforcement_enabled() or not exists
    (select from public.sybil_v218_rollout where automatic_returns) then return 'DISABLED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('veinvite_historical_referral_mainnet:'||p_code,0));
  select * into i from public.invitations where invite_code=p_code and activation_network='mainnet'
    and reward_status='PAID' and reward_paid_at is not null for update;
  if not found or exists(select from public.sybil_v2_referral_invalidations
      where network='mainnet' and invite_code=p_code) then return 'SKIP'; end if;
  select * into f from public.sybil_v218_return_findings where invite_code=p_code and wallet=lower(i.invitee_wallet);
  if not found then return 'NOT_PROVEN'; end if;
  if f.strong is not true then return 'NOT_PROVEN'; end if;
  if i.slot_released_at is null
    or exists(select from public.sybil_v2_wallet_restrictions where network='mainnet'
        and wallet_address=f.wallet and status='ACTIVE')
    or not exists(select from public.sybil_v2_referral_assessments where network='mainnet'
        and invite_code=p_code and state='CLEAR' and (source='SYSTEM' or
          (source='OPERATOR' and updated_at<=i.reward_paid_at and exists(
            select from public.sybil_v2_evidence_records e where e.network='mainnet'
              and e.invite_code=p_code and e.subject_wallet=f.wallet and e.related_wallet=f.sink
              and e.signal_code='V218_B3TR_RETURN' and e.evidence->>'tx'=f.tx
              and e.observed_at>sybil_v2_referral_assessments.updated_at))))
    or exists(select from public.sybil_v2_invitee_reinstatement_events where network='mainnet' and invite_code=p_code)
    or exists(select from public.sybil_v2_appeal_requests where network='mainnet' and invite_code=p_code)
    or exists(select from public.sybil_v218_review_decisions where invite_code=p_code
         and evidence_key in ('PAIRED_RETURN:'||f.tx,'COMMON_DESTINATION:'||f.tx))
    then return 'REVIEW'; end if;
  proof:=to_jsonb(f)||jsonb_build_object('source','SYSTEM','restrictionScope','HISTORICAL_INVITEE_ONLY',
    'policy','sybil-v2.18','pastRewardChanged',false);
  insert into public.sybil_v2_referral_invalidations(network,invitation_id,invite_code,inviter_wallet,
    invitee_wallet,status,case_key,reason_codes,evidence_summary,operator_wallet,operator_reason,decided_at)
    values ('mainnet',i.id,p_code,lower(i.inviter_wallet),f.wallet,'ACTIVE',v_key,codes,proof,null,reason,stamp)
    returning id into v_id;
  insert into public.sybil_v2_wallet_restrictions(wallet_address,network,status,reason_codes,evidence_summary,
    source,related_invite_code,imposed_at)
    values (f.wallet,'mainnet','ACTIVE',codes,proof||jsonb_build_object('historicalInvalidationId',v_id),
      'SYSTEM',p_code,stamp);
  update public.wallet_auth_sessions set revoked_at=stamp
    where wallet_address=f.wallet and revoked_at is null and expires_at>stamp;
  insert into public.sybil_v2_referral_invalidation_events(invalidation_id,action,network,invite_code,
    inviter_wallet,invitee_wallet,case_key,reason_codes,evidence_summary,operator_wallet,operator_reason,created_at)
    values (v_id,'INVALIDATED','mainnet',p_code,lower(i.inviter_wallet),f.wallet,v_key,codes,proof,null,reason,stamp);
  insert into public.invite_notification_history(inviter_wallet,invite_code,kind,stage,event_at,reward_amount_wei,
    dapp_progress,collapsed_progress,friend_wallet,dedupe_key)
    values (lower(i.inviter_wallet),p_code,'SECURITY_REFERRAL_INVALIDATED',6,stamp,null,null,false,f.wallet,
      'security-v3:'||p_code||':SECURITY_REFERRAL_INVALIDATED:'||v_id::text) on conflict (dedupe_key) do nothing;
  return 'INVALIDATED';
end $$;
revoke all on function public.apply_sybil_v218_return(text) from public,anon,authenticated;
grant execute on function public.apply_sybil_v218_return(text) to service_role;
