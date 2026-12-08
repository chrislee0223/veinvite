-- Read-only audit correction: validate canonical original/retry funding, not the obsolete original cohort.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF md5(pg_get_functiondef('public.read_reward_x_promotion_shadow_audit(text)'::regprocedure)) <> 'ac52e0c9c98aca06c178eb16a17a4989' THEN RAISE EXCEPTION 'read_reward_x_promotion_shadow_audit changed'; END IF;
 IF md5(pg_get_functiondef('public.read_reward_x_promotion_financial_integrity_audit_v1(text)'::regprocedure)) <> 'd2e646b4ffefca70cc2c97bda0e55469' THEN RAISE EXCEPTION 'read_reward_x_promotion_financial_integrity_audit_v1 changed'; END IF;
 IF md5(pg_get_functiondef('public.read_effective_mission_reward_funding_v1(text,text)'::regprocedure)) <> 'a1433bca8f8907332f2d4fb042b0ff35' THEN RAISE EXCEPTION 'canonical funding reader changed'; END IF;
END;
$guard$;
CREATE OR REPLACE FUNCTION public.read_reward_x_promotion_financial_integrity_audit_v1(p_network text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_network text := lower(btrim(coalesce(p_network,'')));
  v_live_splits integer := 0;
  v_split_calculation integer := 0;
  v_queue_binding integer := 0;
  v_source_binding integer := 0;
  v_obligation_binding integer := 0;
  v_core_payout_amount integer := 0;
  v_core_paid_without_receipt integer := 0;
  v_signed_without_submission integer := 0;
  v_submission_without_signed integer := 0;
  v_released_with_signed_commit integer := 0;
  v_intent_verification integer := 0;
  v_settlement_without_receipt integer := 0;
  v_receipt_without_paid_obligation integer := 0;
  v_paid_obligation_without_receipt integer := 0;
  v_receipt_binding integer := 0;
begin
  if v_network not in ('mainnet','testnet','testnet-staging') then
    raise exception 'UNSUPPORTED_NETWORK';
  end if;

  select
    count(*)::integer,
    count(*) filter (
      where (s.policy_version='x-promotion-additive-v2' and s.base_amount_wei<>s.reservation_amount_wei)
         or (s.policy_version='x-promotion-withheld-10pct-v3' and s.base_amount_wei+s.promotion_amount_wei<>s.reservation_amount_wei)
         or s.base_amount_wei<>c.base_amount_wei
         or s.promotion_amount_wei<>c.promotion_amount_wei
         or s.promotion_rate_bps<>c.promotion_rate_bps
         or s.promotion_cap_wei<>c.promotion_cap_wei
    )::integer,
    count(*) filter (
      where q.id is null
         or q.id is distinct from s.queue_entry_id
         or q.invite_code is distinct from s.invite_code
         or q.network is distinct from s.network
         or lower(q.recipient_wallet) is distinct from s.recipient_wallet
         or q.reserved_amount_wei is distinct from s.reservation_amount_wei
         or q.reserved_at is null
    )::integer,
    count(*) filter (
      where i.invite_code is null
         or i.activation_network is distinct from s.network
         or lower(i.inviter_wallet) is distinct from s.recipient_wallet
         or f.reward_cohort_round_id is distinct from s.source_reward_cohort_round_id
         or f.reward_funding_allocation_receipt_id is distinct from s.source_allocation_receipt_id
    )::integer
  into
    v_live_splits,
    v_split_calculation,
    v_queue_binding,
    v_source_binding
  from public.reward_x_promotion_splits s
  left join public.reward_queue_entries q
    on q.id=s.queue_entry_id
  left join public.invitations i
    on i.invite_code=s.invite_code
  left join lateral public.read_effective_mission_reward_funding_v1(i.invite_code,s.network) f on true
  left join lateral public.calculate_reward_x_promotion_for_policy_v3(
    s.reservation_amount_wei,s.policy_version
  ) c on true
  where s.network=v_network
    and s.mode='LIVE';

  select count(*)::integer
  into v_obligation_binding
  from public.reward_x_promotion_splits s
  left join public.reward_x_promotion_obligations o
    on o.split_id=s.id
  where s.network=v_network
    and s.mode='LIVE'
    and (
      (
        s.promotion_amount_wei>0
        and (
          o.id is null
          or o.invite_code is distinct from s.invite_code
          or o.network is distinct from s.network
          or o.recipient_wallet is distinct from s.recipient_wallet
          or o.promotion_amount_wei is distinct from s.promotion_amount_wei
          or o.source_reward_cohort_round_id is distinct from s.source_reward_cohort_round_id
          or o.source_allocation_receipt_id is distinct from s.source_allocation_receipt_id
          or o.policy_version is distinct from s.policy_version
        )
      )
      or (
        s.promotion_amount_wei=0
        and o.id is not null
      )
    );

  select count(*)::integer
  into v_core_payout_amount
  from public.reward_x_promotion_splits s
  join public.reward_payouts p
    on p.invite_code=s.invite_code
  where s.network=v_network
    and s.mode='LIVE'
    and (
      lower(p.recipient_wallet) is distinct from s.recipient_wallet
      or p.amount_wei is distinct from s.base_amount_wei
    );

  select count(*)::integer
  into v_core_paid_without_receipt
  from public.reward_x_promotion_splits s
  join public.reward_payouts p
    on p.invite_code=s.invite_code
   and p.status='PAID'
  where s.network=v_network
    and s.mode='LIVE'
    and not exists (
      select 1
      from public.reward_receipts r
      where r.payout_id=p.id
        and r.invite_code=s.invite_code
        and r.network=s.network
        and r.recipient_wallet=s.recipient_wallet
        and r.amount_wei=s.base_amount_wei
        and r.tx_id=p.tx_id
        and r.paid_at is not null
    );

  select count(*)::integer
  into v_signed_without_submission
  from public.reward_x_promotion_payout_signed_transactions st
  join public.reward_x_promotion_payout_intents pi
    on pi.id=st.intent_id
  where st.network=v_network
    and not exists (
      select 1
      from public.reward_x_promotion_payout_submissions ps
      where ps.signed_transaction_id=st.id
        and ps.intent_id=st.intent_id
        and ps.manifest_id=st.manifest_id
        and ps.manifest_hash=st.manifest_hash
        and ps.tx_id=st.tx_id
        and ps.operator_wallet=st.operator_wallet
        and ps.network=st.network
    );

  select count(*)::integer
  into v_submission_without_signed
  from public.reward_x_promotion_payout_submissions ps
  where ps.network=v_network
    and not exists (
      select 1
      from public.reward_x_promotion_payout_signed_transactions st
      where st.id=ps.signed_transaction_id
        and st.intent_id=ps.intent_id
        and st.manifest_id=ps.manifest_id
        and st.manifest_hash=ps.manifest_hash
        and st.tx_id=ps.tx_id
        and st.operator_wallet=ps.operator_wallet
        and st.network=ps.network
    );

  select count(*)::integer
  into v_released_with_signed_commit
  from public.reward_x_promotion_obligations o
  where o.network=v_network
    and o.financial_state='RELEASED'
    and exists (
      select 1
      from public.reward_x_promotion_payout_intents pi
      join public.reward_x_promotion_payout_signed_transactions st
        on st.intent_id=pi.id
      where pi.obligation_id=o.id
        and pi.network=o.network
    );

  select count(*)::integer
  into v_intent_verification
  from public.reward_x_promotion_payout_intents pi
  left join public.reward_x_promotion_post_verifications pv
    on pv.id=pi.verification_id
  left join public.reward_x_promotion_obligations o
    on o.id=pi.obligation_id
  left join public.reward_x_promotion_splits s
    on s.id=pi.split_id
  where pi.network=v_network
    and (
      pv.id is null
      or pv.verification_state<>'FINAL_VERIFIED'
      or pv.invalidated_at is not null
      or pv.obligation_id<>pi.obligation_id
      or pv.split_id<>pi.split_id
      or pv.invite_code<>pi.invite_code
      or pv.network<>pi.network
      or pv.recipient_wallet<>pi.recipient_wallet
      or pv.x_post_id<>pi.x_post_id
      or pv.x_author_id<>pi.x_author_id
      or o.id is null
      or s.id is null
      or o.split_id<>s.id
      or o.invite_code<>pi.invite_code
      or o.network<>pi.network
      or o.recipient_wallet<>pi.recipient_wallet
      or o.promotion_amount_wei<>pi.amount_wei
      or s.promotion_amount_wei<>pi.amount_wei
      or pi.source_reward_cohort_round_id<>s.source_reward_cohort_round_id
      or pi.source_allocation_receipt_id<>s.source_allocation_receipt_id
      or pi.policy_version<>s.policy_version
    );

  select count(*)::integer
  into v_settlement_without_receipt
  from public.reward_x_promotion_payout_settlements ps
  join public.reward_x_promotion_payout_intents pi
    on pi.id=ps.intent_id
  where ps.network=v_network
    and not exists (
      select 1
      from public.reward_x_promotion_receipts r
      where r.settlement_id=ps.id
        and r.intent_id=ps.intent_id
        and r.network=ps.network
        and r.tx_id=ps.tx_id
        and r.invite_code=pi.invite_code
        and r.recipient_wallet=pi.recipient_wallet
        and r.amount_wei=pi.amount_wei
        and r.public_proof_id=pi.public_proof_id
        and r.paid_at=ps.paid_at
    );

  select count(*)::integer
  into v_receipt_without_paid_obligation
  from public.reward_x_promotion_receipts r
  left join public.reward_x_promotion_obligations o
    on o.id=r.obligation_id
  where r.network=v_network
    and (
      o.id is null
      or o.financial_state<>'PAID'
      or o.paid_at is null
    );

  select count(*)::integer
  into v_paid_obligation_without_receipt
  from public.reward_x_promotion_obligations o
  where o.network=v_network
    and o.financial_state='PAID'
    and not exists (
      select 1
      from public.reward_x_promotion_receipts r
      where r.obligation_id=o.id
        and r.invite_code=o.invite_code
        and r.network=o.network
        and r.recipient_wallet=o.recipient_wallet
        and r.amount_wei=o.promotion_amount_wei
        and r.paid_at=o.paid_at
    );

  select count(*)::integer
  into v_receipt_binding
  from public.reward_x_promotion_receipts r
  left join public.reward_x_promotion_payout_intents pi
    on pi.id=r.intent_id
  left join public.reward_x_promotion_payout_settlements ps
    on ps.id=r.settlement_id
  left join public.reward_x_promotion_obligations o
    on o.id=r.obligation_id
  left join public.reward_x_promotion_splits s
    on s.id=r.split_id
  where r.network=v_network
    and (
      pi.id is null
      or ps.id is null
      or o.id is null
      or s.id is null
      or pi.obligation_id<>r.obligation_id
      or pi.split_id<>r.split_id
      or pi.invite_code<>r.invite_code
      or pi.network<>r.network
      or pi.recipient_wallet<>r.recipient_wallet
      or pi.amount_wei<>r.amount_wei
      or pi.public_proof_id<>r.public_proof_id
      or pi.x_post_id<>r.x_post_id
      or pi.x_author_id<>r.x_author_id
      or ps.intent_id<>r.intent_id
      or ps.tx_id<>r.tx_id
      or ps.network<>r.network
      or ps.paid_at<>r.paid_at
      or o.split_id<>r.split_id
      or o.invite_code<>r.invite_code
      or o.network<>r.network
      or o.recipient_wallet<>r.recipient_wallet
      or o.promotion_amount_wei<>r.amount_wei
      or o.source_reward_cohort_round_id<>r.source_reward_cohort_round_id
      or o.source_allocation_receipt_id<>r.source_allocation_receipt_id
      or s.invite_code<>r.invite_code
      or s.network<>r.network
      or s.recipient_wallet<>r.recipient_wallet
      or s.promotion_amount_wei<>r.amount_wei
      or s.source_reward_cohort_round_id<>r.source_reward_cohort_round_id
      or s.source_allocation_receipt_id<>r.source_allocation_receipt_id
    );

  return jsonb_build_object(
    'ok',
      v_split_calculation=0
      and v_queue_binding=0
      and v_source_binding=0
      and v_obligation_binding=0
      and v_core_payout_amount=0
      and v_core_paid_without_receipt=0
      and v_signed_without_submission=0
      and v_submission_without_signed=0
      and v_released_with_signed_commit=0
      and v_intent_verification=0
      and v_settlement_without_receipt=0
      and v_receipt_without_paid_obligation=0
      and v_paid_obligation_without_receipt=0
      and v_receipt_binding=0,
    'network',v_network,
    'liveSplitCount',v_live_splits,
    'violations',jsonb_build_object(
      'splitCalculation',v_split_calculation,
      'queueBinding',v_queue_binding,
      'sourceBinding',v_source_binding,
      'obligationBinding',v_obligation_binding,
      'corePayoutAmount',v_core_payout_amount,
      'corePaidWithoutReceipt',v_core_paid_without_receipt,
      'signedWithoutSubmission',v_signed_without_submission,
      'submissionWithoutSigned',v_submission_without_signed,
      'releasedWithSignedCommit',v_released_with_signed_commit,
      'intentVerification',v_intent_verification,
      'settlementWithoutReceipt',v_settlement_without_receipt,
      'receiptWithoutPaidObligation',v_receipt_without_paid_obligation,
      'paidObligationWithoutReceipt',v_paid_obligation_without_receipt,
      'receiptBinding',v_receipt_binding
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.read_reward_x_promotion_shadow_audit(p_network text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_network text := lower(btrim(p_network));
  v_cfg public.reward_runtime_config%rowtype;
  v_total_count integer := 0;
  v_shadow_count integer := 0;
  v_live_count integer := 0;
  v_conservation_mismatch integer := 0;
  v_calculation_mismatch integer := 0;
  v_queue_mismatch integer := 0;
  v_source_mismatch integer := 0;
  v_window_mismatch integer := 0;
  v_policy_mismatch integer := 0;
  v_missing_projection integer := 0;
  v_reservation numeric(78,0) := 0;
  v_base numeric(78,0) := 0;
  v_promotion numeric(78,0) := 0;
begin
  if v_network not in ('mainnet','testnet','testnet-staging') then
    raise exception 'UNSUPPORTED_NETWORK';
  end if;

  select * into v_cfg
  from public.reward_runtime_config
  where id=1;

  if not found then
    raise exception 'REWARD_RUNTIME_CONFIG_MISSING';
  end if;

  with audited as (
    select
      s.*,
      q.id as queue_found_id,
      q.invite_code as queue_invite_code,
      q.network as queue_network,
      lower(q.recipient_wallet) as queue_recipient_wallet,
      q.reserved_amount_wei as queue_reserved_amount_wei,
      q.reserved_at as queue_reserved_at,
      i.invite_code as invitation_found_code,
      i.created_at as invitation_created_at,
      lower(i.inviter_wallet) as invitation_inviter_wallet,
      i.activation_network as invitation_network,
      f.reward_cohort_round_id as invitation_cohort_round_id,
      f.reward_funding_allocation_receipt_id as invitation_allocation_receipt_id,
      c.base_amount_wei as expected_base_amount_wei,
      c.promotion_amount_wei as expected_promotion_amount_wei,
      c.promotion_rate_bps as expected_promotion_rate_bps,
      c.promotion_cap_wei as expected_promotion_cap_wei
    from public.reward_x_promotion_splits s
    left join public.reward_queue_entries q
      on q.id=s.queue_entry_id
    left join public.invitations i
      on i.invite_code=s.invite_code
    left join lateral public.read_effective_mission_reward_funding_v1(i.invite_code,s.network) f on true
    cross join lateral public.calculate_reward_x_promotion_for_policy_v3(
      s.reservation_amount_wei,s.policy_version
    ) c
    where s.network=v_network
  )
  select
    count(*)::integer,
    count(*) filter (where mode='SHADOW')::integer,
    count(*) filter (where mode='LIVE')::integer,
    count(*) filter (
      where (policy_version='x-promotion-additive-v2' and base_amount_wei<>reservation_amount_wei)
        or (policy_version='x-promotion-withheld-10pct-v3' and base_amount_wei+promotion_amount_wei<>reservation_amount_wei)
    )::integer,
    count(*) filter (
      where base_amount_wei<>expected_base_amount_wei
         or promotion_amount_wei<>expected_promotion_amount_wei
         or promotion_rate_bps<>expected_promotion_rate_bps
         or promotion_cap_wei<>expected_promotion_cap_wei
    )::integer,
    count(*) filter (
      where queue_found_id is null
         or queue_invite_code<>invite_code
         or queue_network<>network
         or queue_recipient_wallet<>recipient_wallet
         or queue_reserved_amount_wei<>reservation_amount_wei
         or queue_reserved_at is null
    )::integer,
    count(*) filter (
      where invitation_found_code is null
         or invitation_inviter_wallet<>recipient_wallet
         or invitation_network<>network
         or invitation_cohort_round_id is distinct from source_reward_cohort_round_id
         or invitation_allocation_receipt_id is distinct from source_allocation_receipt_id
    )::integer,
    count(*) filter (
      where (
        mode='SHADOW'
        and (
          v_cfg.reward_x_promotion_shadow_started_at is null
          or queue_reserved_at is null
          or queue_reserved_at<v_cfg.reward_x_promotion_shadow_started_at
          or (
            v_cfg.reward_x_promotion_live_started_at is not null
            and queue_reserved_at>=v_cfg.reward_x_promotion_live_started_at
          )
        )
      )
      or (
        mode='LIVE'
        and (
          v_cfg.reward_x_promotion_live_started_at is null
          or queue_reserved_at is null
          or queue_reserved_at<v_cfg.reward_x_promotion_live_started_at
        )
      )
    )::integer,
    count(*) filter (
      where policy_version is distinct from
         (case when v_cfg.reward_x_promotion_v3_cutover_at is not null
                     and invitation_created_at>=v_cfg.reward_x_promotion_v3_cutover_at
                     and (v_cfg.reward_x_promotion_v3_sunset_at is null
                          or invitation_created_at<v_cfg.reward_x_promotion_v3_sunset_at)
               then 'x-promotion-withheld-10pct-v3'
               else 'x-promotion-additive-v2' end)
    )::integer,
    coalesce(sum(reservation_amount_wei),0),
    coalesce(sum(base_amount_wei),0),
    coalesce(sum(promotion_amount_wei),0)
  into
    v_total_count,
    v_shadow_count,
    v_live_count,
    v_conservation_mismatch,
    v_calculation_mismatch,
    v_queue_mismatch,
    v_source_mismatch,
    v_window_mismatch,
    v_policy_mismatch,
    v_reservation,
    v_base,
    v_promotion
  from audited;

  select count(*)::integer
  into v_missing_projection
  from public.reward_queue_entries q
  join public.invitations i
    on i.invite_code=q.invite_code
  where q.network=v_network
    and q.reserved_amount_wei is not null
    and q.reserved_amount_wei>0
    and q.reserved_at is not null
    and v_cfg.reward_x_promotion_shadow_started_at is not null
    and q.reserved_at>=v_cfg.reward_x_promotion_shadow_started_at
    and (
      v_cfg.reward_x_promotion_live_started_at is null
      or q.reserved_at<v_cfg.reward_x_promotion_live_started_at
    )
    and i.reward_cohort_round_id is not null
    and i.reward_funding_allocation_receipt_id is not null
    and not exists (
      select 1
      from public.reward_x_promotion_splits s
      where s.invite_code=q.invite_code
    );

  return jsonb_build_object(
    'ok',
      v_conservation_mismatch=0
      and v_calculation_mismatch=0
      and v_queue_mismatch=0
      and v_source_mismatch=0
      and v_window_mismatch=0
      and v_policy_mismatch=0
      and v_missing_projection=0,
    'network',v_network,
    'shadowEnabled',v_cfg.reward_x_promotion_shadow_enabled,
    'liveEnabled',v_cfg.reward_x_promotion_enabled,
    'policyVersion',v_cfg.reward_x_promotion_policy_version,
    'shadowStartedAt',v_cfg.reward_x_promotion_shadow_started_at,
    'liveStartedAt',v_cfg.reward_x_promotion_live_started_at,
    'totalCount',v_total_count,
    'shadowCount',v_shadow_count,
    'liveCount',v_live_count,
    'reservationWei',v_reservation::text,
    'baseWei',v_base::text,
    'promotionWei',v_promotion::text,
    'violations',jsonb_build_object(
      'conservation',v_conservation_mismatch,
      'calculation',v_calculation_mismatch,
      'queueBinding',v_queue_mismatch,
      'sourceBinding',v_source_mismatch,
      'activationWindow',v_window_mismatch,
      'policyVersion',v_policy_mismatch,
      'missingProjection',v_missing_projection
    )
  );
end;
$function$;

COMMIT;
