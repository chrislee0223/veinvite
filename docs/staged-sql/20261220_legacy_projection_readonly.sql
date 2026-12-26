-- Read only. Run privately. Never commit the result or send it to preview.
-- Numeric aliases replace addresses. The per-account balances are still sensitive.
with completed as (
 select i.inviter_wallet parent,i.invitee_wallet child,i.vote_round_id vr,i.invite_code,
  i.reward_status='ELIGIBLE' pending,
  exists(select from sybil_v2_referral_invalidations v where v.network='mainnet' and v.invitation_id=i.id and v.status='ACTIVE') invalidated,
  exists(select from operator_sybil_v2_active_invitee_restrictions z where z.network='mainnet' and z.invitee_wallet=i.invitee_wallet) restricted,
  a.state='CLEAR' and a.revision>=1 and i.sybil_status='CLEAR' and i.identity_link_status in ('NO_KNOWN_LINK','OPERATOR_CLEARED') cleared,
  i.apps_completed>=3 and i.vote_completed and i.vot3_converted and i.vot3_conversion_tx_id~*'^0x[0-9a-f]{64}$'
    and i.activation_block>0 and i.activation_block<=i.apps_completed_block and i.apps_completed_block<=i.vote_completed_block proof_ok
 from invitations i left join sybil_v2_referral_assessments a on a.network=i.activation_network and a.invite_code=i.invite_code
 where i.activation_network='mainnet' and i.status='COMPLETED'
), nodes as (
 select wallet,row_number() over(order by wallet) n from (select child wallet from completed union select parent from completed) u
), receipts as (
 select recipient_wallet wallet,sum(amount_wei) paid from reward_receipts where network='mainnet' group by 1
), debts as (
 select recipient_wallet wallet,remaining_recovery_wei due from operator_reward_recovery_balances where network='mainnet' and remaining_recovery_wei>0
)
select (select coalesce(sum(paid),0)::text from receipts) paid,(select coalesce(sum(due),0)::text from debts) due,
 (select count(*) from completed) completed_count,(select count(*) from nodes) node_count,
 jsonb_agg(jsonb_build_array(n.n,p.n,c.vr,c.pending,c.invalidated,c.restricted,c.cleared,c.proof_ok,
 coalesce(r.paid,0)::text,coalesce(d.due,0)::text,
 not exists(select from invitations i where i.activation_network='mainnet' and i.invitee_wallet=n.wallet and i.status<>'CANCELLED')) order by n.n) records
from nodes n left join completed c on n.wallet=c.child left join nodes p on p.wallet=c.parent
left join receipts r on r.wallet=n.wallet left join debts d on d.wallet=n.wallet;
