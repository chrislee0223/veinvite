-- VeInvite v2.18: canonical evidence gates, never rewrite a finalized transfer.
-- Only the service role can inspect cross-wallet evidence.
set local lock_timeout = '3s';
-- Service-role configuration. A rollout never changes earlier payouts.
create table public.sybil_v218_rollout (
  singleton boolean primary key default true check (singleton),
  started_at timestamptz not null default clock_timestamp(),
  automatic_returns boolean not null default false
);
alter table public.sybil_v218_rollout enable row level security;
revoke all on public.sybil_v218_rollout from public,anon,authenticated;
revoke all on public.sybil_v218_rollout from service_role;
grant select on public.sybil_v218_rollout to service_role;
insert into public.sybil_v218_rollout default values;

create table public.sybil_v218_review_decisions (
  invite_code text not null references public.invitations(invite_code),
  evidence_key text not null, operator_wallet text not null check(operator_wallet ~ '^0x[0-9a-f]{40}$'),
  reason text not null check(length(btrim(reason)) between 12 and 500),
  cleared_at timestamptz not null default clock_timestamp(),
  primary key(invite_code,evidence_key)
);
alter table public.sybil_v218_review_decisions enable row level security;
revoke all on public.sybil_v218_review_decisions from public,anon,authenticated,service_role;
grant select,insert on public.sybil_v218_review_decisions to service_role;

create view public.sybil_v218_funding_sources with (security_invoker=true) as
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
  order by i.invite_code,(e.evidence->>'throughBlock')::bigint desc,e.created_at desc
)
select s.invite_code,s.wallet,s.parent,s.converted,s.voted,s.created_at,
  x->>'sender' funder, bool_or(x->>'asset'='B3TR') b3tr, bool_or(x->>'asset'='VTHO') vtho
from snapshots s left join lateral jsonb_array_elements(s.evidence->'sources') x
  on x->>'sender' ~ '^0x[0-9a-f]{40}$' and x->>'sender'<>s.wallet
  and (x->>'totalAmountWei')::numeric>0
  and not exists (select from public.sybil_v2_cluster_hub_allowlist a
    where a.network='mainnet' and lower(a.wallet_address)=x->>'sender')
group by s.invite_code,s.wallet,s.parent,s.converted,s.voted,s.created_at,x->>'sender';
revoke all on public.sybil_v218_funding_sources from public,anon,authenticated;
grant select on public.sybil_v218_funding_sources to service_role;

create function public.sybil_v218_funding_check(p_code text) returns jsonb
language sql stable security invoker set search_path=pg_catalog,public as $$
  with f as materialized (select * from public.sybil_v218_funding_sources),
  peers as (
    select a.funder, a.b3tr,a.vtho,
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
  )
  select jsonb_build_object('ready',exists(select from f where invite_code=p_code),
    'hold',exists(select from matches),
    'matches',coalesce((select jsonb_agg(to_jsonb(m) order by m.funder) from matches m),'[]'::jsonb))
$$;
revoke all on function public.sybil_v218_funding_check(text) from public,anon,authenticated;
grant execute on function public.sybil_v218_funding_check(text) to service_role;

-- Re-read on queue transitions. Do not enqueue on stale system clearance.
-- A manual CLEAR remains authoritative for the specific evidence it resolved.
create function public.guard_sybil_v218_funding() returns trigger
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
      (result->>'hold'='true' and (a.source<>'OPERATOR' or exists (
        select from public.sybil_v218_funding_sources s where s.created_at>a.updated_at
        and exists(select from jsonb_array_elements(result->'matches') m where m->>'funder'=s.funder)
      ))) then raise exception 'SYBIL_V218_REASSESSMENT_REQUIRED'; end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_sybil_v218_funding() from public,anon,authenticated;
create trigger zzzz_sybil_v218_funding_gate before insert or update of status,sybil_clearance_id
on public.reward_queue_entries for each row execute function public.guard_sybil_v218_funding();

-- Only settled mainnet referrals with matching chain receipts. The cursor is
-- append-only. The reader keeps a five-minute lookahead for the gas movement.
create view public.sybil_v218_return_due with (security_invoker=true) as
select i.invite_code,lower(i.invitee_wallet) wallet,i.vote_completed_block vote_block,
  r.payout_block_number paid_block, c.last_block, c.last_check
from public.invitations i join public.operator_reward_recipient_b3tr_evidence r
  on r.invite_code=i.invite_code and r.network=i.activation_network
  and lower(r.recipient_wallet)=lower(i.inviter_wallet) and r.chain_evidence_matches
left join lateral (
  select max(e.observed_block) last_block,max(e.created_at) last_check
  from public.sybil_v2_evidence_records e where e.network='mainnet'
    and e.invite_code=i.invite_code and e.subject_wallet=lower(i.invitee_wallet)
    and e.signal_code='V218_RETURN_SCAN_COMPLETE'
) c on true
where i.activation_network='mainnet' and i.reward_status='PAID' and i.vote_completed
  and i.vote_completed_block>0 and r.payout_block_number>=i.vote_completed_block
  and (c.last_block is null or c.last_block<r.payout_block_number+259200)
  and (c.last_check is null or c.last_check<now()-interval '12 hours')
  and not public.is_sybil_v2_referral_invalidated(i.invite_code,'mainnet')
  and not exists(select from public.sybil_v2_referral_invalidations h where h.network='mainnet' and h.invite_code=i.invite_code)
  and public.sybil_v2_enforcement_enabled();
revoke all on public.sybil_v218_return_due from public,anon,authenticated;
grant select on public.sybil_v218_return_due to service_role;


-- Post-settlement referral evidence stays separate from the inviter's risk profile.
-- No synthetic operator identity for automated actions. A NULL actor is reserved
-- strictly for this versioned system case, never for a manual decision.
alter table public.sybil_v2_referral_invalidations alter column operator_wallet drop not null,
 add constraint sybil_v218_invalidation_actor check (operator_wallet is not null or
   (case_key='system-v218:'||invite_code and reason_codes @> '["V218_DIRECT_RETURN"]'
    and evidence_summary->>'source'='SYSTEM') is true);
alter table public.sybil_v2_referral_invalidation_events alter column operator_wallet drop not null,
 add constraint sybil_v218_event_actor check (operator_wallet is not null or
   (action='INVALIDATED' and case_key='system-v218:'||invite_code and reason_codes @> '["V218_DIRECT_RETURN"]'
    and evidence_summary->>'source'='SYSTEM') is true);

-- Match only the system restriction issued for this exact invalidation on appeal.
create function public.restore_sybil_v218_invitee() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if old.status='ACTIVE' and new.status='REINSTATED' and old.operator_wallet is null then
    update public.sybil_v2_wallet_restrictions set status='REINSTATED', resolved_at=new.reinstated_at
      where network=old.network and related_invite_code=old.invite_code and wallet_address=old.invitee_wallet
        and status='ACTIVE' and source='SYSTEM' and evidence_summary->>'historicalInvalidationId'=old.id::text;
  end if;
  return new;
end $$;
revoke all on function public.restore_sybil_v218_invitee() from public,anon,authenticated;
create trigger restore_sybil_v218_invitee after update of status on public.sybil_v2_referral_invalidations
for each row execute function public.restore_sybil_v218_invitee();

-- Calculate actual 30-minute sliding windows (no wall-clock buckets). Each
-- member must personally send both assets. Multiple transfers from one wallet
-- cannot stand in for multiple people. Unknown destinations stay review-only.
create view public.sybil_v218_return_findings with (security_invoker=true) as
with transfers as materialized (
 select distinct e.invite_code, e.subject_wallet wallet,e.related_wallet sink,
   e.observed_at sent,e.evidence->>'tx' tx,
   (e.evidence->>'direct'='true' and e.evidence->>'gasWei' ~ '^[1-9][0-9]*$' and e.evidence->>'plainAccount'='true'
    and e.evidence->>'gasTx' ~ '^0x[0-9a-f]{64}$' and e.evidence->>'gasTx'<>e.evidence->>'tx'
    and (e.evidence->>'gasDelay')::int between 1 and 300) paired
 from public.sybil_v2_evidence_records e
 join public.invitations i on i.invite_code=e.invite_code and i.activation_network=e.network
  and lower(i.invitee_wallet)=e.subject_wallet and i.reward_status='PAID'
 join public.operator_reward_recipient_b3tr_evidence r on r.network=e.network and r.invite_code=i.invite_code
  and r.chain_evidence_matches and lower(r.recipient_wallet)=lower(i.inviter_wallet)
 where e.network='mainnet' and e.signal_code='V218_B3TR_RETURN'
  and i.reward_paid_at >= (select started_at from public.sybil_v218_rollout)
  and e.evidence_family='POST_PAYOUT' and e.evidence->>'amountWei' ~ '^[1-9][0-9]*$'
  and e.subject_wallet<>e.related_wallet and e.evidence->>'tx' ~ '^0x[0-9a-f]{64}$'
  and e.observed_block>i.vote_completed_block and e.observed_block<=r.payout_block_number+259200
  and e.observed_at is not null and e.observed_at>=i.vote_completed_at and e.evidence->>'plainAccount'='true'
  and not exists(select from public.sybil_v2_cluster_hub_allowlist h
    where h.network=e.network and lower(h.wallet_address)=e.related_wallet)
  and not exists(select from public.sybil_v2_referral_invalidations v
    where v.invite_code=i.invite_code and v.network=e.network and v.status='REINSTATED')
  and not exists(select from public.sybil_v218_review_decisions m
    where m.invite_code=e.invite_code and m.evidence_key in
      ('PAIRED_RETURN:'||(e.evidence->>'tx'), 'COMMON_DESTINATION:'||(e.evidence->>'tx')))
), windows as (
 select a.sent start_at,b.* from (select distinct sink,sent from transfers) a
 join transfers b on b.sink=a.sink and b.sent between a.sent and a.sent+interval '30 minutes'
), grouped as (
 select sink,start_at,count(distinct wallet) wallets from windows
 group by sink,start_at having count(distinct wallet)>=3 and count(distinct tx)>=3
), members as (
 select w.*,g.wallets,s.funder,s.converted
 from windows w join grouped g using(sink,start_at)
 left join public.sybil_v218_funding_sources s on s.invite_code=w.invite_code and s.vtho and w.paired
), confirmed as (
 select sink,start_at,funder, array_agg(distinct tx order by tx) txs
 from members m where paired and funder is not null and
   exists(select from members peer join public.invitations k on k.invite_code=peer.invite_code
    where peer.paired and peer.sink=m.sink and peer.start_at=m.start_at and peer.funder=m.funder
      and lower(k.inviter_wallet)=m.sink and k.activated_at<=peer.sent)
 group by sink,start_at,funder having count(distinct wallet)>=3 and count(distinct tx)>=3
), findings as (
 select m.*, c.txs, (c.txs is not null and m.paired) strong
 from members m left join confirmed c using(sink,start_at,funder)
)
select distinct on (invite_code) invite_code,wallet,sink,start_at,tx,txs,wallets,funder,strong
from findings order by invite_code,strong desc,start_at,sink,tx,funder;
revoke all on public.sybil_v218_return_findings from public,anon,authenticated;
grant select on public.sybil_v218_return_findings to service_role;

-- New system actions use the same invalidation, event, slot, notification
-- and recovery authorities as historical decisions. Serialize on the same key.
create function public.apply_sybil_v218_return(p_code text) returns text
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
        and invite_code=p_code and source='SYSTEM' and state='CLEAR')
    or exists(select from public.sybil_v2_invitee_reinstatement_events where network='mainnet' and invite_code=p_code)
    or exists(select from public.sybil_v2_appeal_requests where network='mainnet' and invite_code=p_code)
    or exists(select from public.sybil_v218_review_decisions where invite_code=p_code)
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


-- A shared destination between two inviters is evidence for review only.
-- Expose one subject per referral. Never transfer an inviter's evidence to
-- the invitee as a new automatic restriction, or hold the inviter's slots.
create view public.operator_sybil_v218_review with (security_invoker=true) as
with flows as materialized (
 select distinct f.invite_code,lower(f.recipient_wallet) wallet,lower(f.first_outbound_destination) sink,
   lower(f.first_outbound_tx_id) tx,f.paid_at
 from public.operator_reward_recipient_b3tr_forensics f
 where f.network='mainnet' and f.has_b3tr_flow_scan and f.known_protocol_destination is false
   and f.first_outbound_blocks_after_payout between 0 and 720
   and lower(f.first_outbound_destination)<>lower(f.recipient_wallet)
   and not exists (select from public.sybil_v2_cluster_hub_allowlist x
     where x.network='mainnet' and lower(x.wallet_address)=lower(f.first_outbound_destination))
), hits as (
 select a.invite_code,'INVITER' subject,a.wallet,a.sink,a.tx,'INVITER_CONVERGENCE' reason
 from flows a where a.paid_at >= (select started_at from public.sybil_v218_rollout)
   and exists(select from flows b where b.sink=a.sink and b.wallet<>a.wallet and b.tx<>a.tx)
 union all
 select invite_code,'INVITEE',wallet,sink,tx,case when strong then 'PAIRED_RETURN' else 'COMMON_DESTINATION' end
 from public.sybil_v218_return_findings
)
select h.*,h.reason||':'||h.tx evidence_key from hits h
where not exists (select from public.sybil_v2_referral_invalidations v
    where v.network='mainnet' and v.invite_code=h.invite_code)
  and not exists (select from public.sybil_v218_review_decisions c
    where c.invite_code=h.invite_code and c.evidence_key=h.reason||':'||h.tx);
revoke all on public.operator_sybil_v218_review from public,anon,authenticated;
grant select on public.operator_sybil_v218_review to service_role;

create function public.notify_sybil_v218_operator() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare n integer;
begin
  if new.network='mainnet' and public.sybil_v2_enforcement_enabled() then
    select count(*) into n from public.operator_sybil_v218_review;
    if n>0 then
      new.alerts:=coalesce(new.alerts,'[]'::jsonb)||jsonb_build_array(jsonb_build_object(
        'code','SYBIL_V218_RETURN_REVIEW','observed',n,'severity','WARNING',
        'message','Check operator_sybil_v218_review for post-payment transfers. Review each subject separately.'));
      new.alert_count:=jsonb_array_length(new.alerts);
      if new.severity='NORMAL' then new.severity:='WARNING'; end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.notify_sybil_v218_operator() from public,anon,authenticated;
create trigger ag_sybil_v218_operator before insert on public.operator_monitor_snapshots
for each row execute function public.notify_sybil_v218_operator();
