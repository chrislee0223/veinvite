-- Match the automatic decision cutoff. No historical scans or retroactive actions.
create or replace view public.sybil_v218_return_due with (security_invoker=true) as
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
  and i.reward_paid_at >= (select started_at from public.sybil_v218_rollout)
  and i.vote_completed_block>0 and r.payout_block_number>=i.vote_completed_block
  and (c.last_block is null or c.last_block<r.payout_block_number+259200)
  and (c.last_check is null or c.last_check<now()-interval '12 hours')
  and not public.is_sybil_v2_referral_invalidated(i.invite_code,'mainnet')
  and not exists(select from public.sybil_v2_referral_invalidations h where h.network='mainnet' and h.invite_code=i.invite_code)
  and public.sybil_v2_enforcement_enabled();
revoke all on public.sybil_v218_return_due from public,anon,authenticated;
grant select on public.sybil_v218_return_due to service_role;
