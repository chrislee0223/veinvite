BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('public.commit_reward_reservation(text,text,numeric,numeric,numeric,text,bigint,bigint,jsonb)'::regprocedure)) IS DISTINCT FROM 'ab5318e6c898e8be79ab5f6deda37ba5'
 THEN RAISE EXCEPTION 'ROLLING_WINDOW_SOURCE_DRIFT: commit_reward_reservation'; END IF;
 IF md5(pg_get_functiondef('public.guard_vote_round_close_single_reservation_v1()'::regprocedure)) IS DISTINCT FROM 'c1ddee451beea7532aa06d1f920ab310'
 THEN RAISE EXCEPTION 'ROLLING_WINDOW_SOURCE_DRIFT: guard_vote_round_close_single_reservation_v1'; END IF;
 IF md5(pg_get_functiondef('public.read_outstanding_reward_liability(text,text)'::regprocedure)) IS DISTINCT FROM 'ea5908bac4e381285e9216fe32c1d730'
 THEN RAISE EXCEPTION 'ROLLING_WINDOW_SOURCE_DRIFT: read_outstanding_reward_liability'; END IF;
 IF md5(pg_get_functiondef('public.read_vote_window_immediate_mode_v1(text)'::regprocedure)) IS DISTINCT FROM '48a379a26ea6dc3ae8c7de03488db6fe'
 THEN RAISE EXCEPTION 'ROLLING_WINDOW_SOURCE_DRIFT: read_vote_window_immediate_mode_v1'; END IF;
 IF md5(pg_get_functiondef('public.validate_reward_x_promotion_split()'::regprocedure)) IS DISTINCT FROM '180ae460545a7a96d3aff93fc2b3cf4f'
 THEN RAISE EXCEPTION 'ROLLING_WINDOW_SOURCE_DRIFT: validate_reward_x_promotion_split'; END IF;
END;
$preflight$;
-- Read-only membership authority for a rolling immediate reward window.
-- Staged: no activation, payout, reservation, or data mutation.
CREATE OR REPLACE FUNCTION reward_admission_bridge.read_live_vote_window_members_v2(
  p_network text, p_vote_round_id bigint
) RETURNS TABLE(invitation_id uuid, invite_code text, attempt_id bigint, legacy_x boolean)
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
 SELECT i.id,i.invite_code,latest.id,
        public.reward_x_promotion_policy_for_invitation_v3(i.invite_code)='x-promotion-additive-v2'
 FROM public.invitations i
 LEFT JOIN LATERAL (
   SELECT a.id,a.state,a.dapp_round_id,a.vote_round_id
   FROM reward_admission_bridge.mission_retry_attempts_v1 a
   WHERE a.invitation_id=i.id AND a.network=i.activation_network
   ORDER BY a.attempt_no DESC LIMIT 1
 ) latest ON true
 WHERE p_network IN ('mainnet','testnet','testnet-staging')
   AND p_vote_round_id>1 AND i.activation_network=p_network
   AND i.invitee_wallet IS NOT NULL AND i.inviter_wallet IS NOT NULL
   AND i.eligibility_check_id IS NOT NULL
   AND i.status IN ('ACTIVATING','UNDER_REVIEW','COMPLETED')
   AND i.reward_status IN ('PENDING','ELIGIBLE')
   AND i.sybil_status<>'BLOCKED' AND i.ineligible_at IS NULL
   AND i.slot_released_at IS NULL
   AND (i.vote_round_id IS NULL OR i.vote_round_id=p_vote_round_id)
   AND NOT EXISTS(SELECT 1 FROM public.reward_queue_entries q
     WHERE q.network=p_network AND q.invite_code=i.invite_code)
   AND NOT EXISTS(SELECT 1 FROM public.reward_recovery_settlements s
     WHERE s.invite_code=i.invite_code)
   AND NOT EXISTS(SELECT 1 FROM public.reward_reservation_legacy_exclusions x
     WHERE x.invite_code=i.invite_code)
   AND (
     (latest.id IS NULL AND i.reward_cohort_round_id=p_vote_round_id-1)
     OR (latest.id IS NOT NULL AND latest.state='ACTIVE'
         AND latest.dapp_round_id=p_vote_round_id-1
         AND latest.vote_round_id=p_vote_round_id)
   )
   AND NOT EXISTS(
     SELECT 1 FROM reward_admission_bridge.mission_two_round_resolution_v1 r
     WHERE r.invitation_id=i.id AND r.network=p_network
       AND r.dapp_round_id=p_vote_round_id-1 AND NOT r.complete
   )
 ORDER BY i.id;
$function$;
REVOKE ALL ON FUNCTION reward_admission_bridge.read_live_vote_window_members_v2(text,bigint)
 FROM PUBLIC,anon,authenticated,service_role;

-- Draft financial authority: inactive until a separate reviewed activation.
ALTER TABLE reward_admission_bridge.vote_window_immediate_settings
 ADD COLUMN rolling_from_vote_round_id bigint
 CHECK (rolling_from_vote_round_id IS NULL OR rolling_from_vote_round_id>last_vote_round_id);
CREATE TABLE reward_admission_bridge.vote_window_rolling_quotes_v2 (
 network text NOT NULL CHECK(network IN ('mainnet','testnet','testnet-staging')),
 vote_round_id bigint NOT NULL CHECK(vote_round_id>1),
 participant_count bigint NOT NULL CHECK(participant_count BETWEEN 1 AND 5000),
 legacy_participant_count bigint NOT NULL CHECK(legacy_participant_count BETWEEN 0 AND participant_count),
 quote_wei numeric(78,0) NOT NULL CHECK(quote_wei>0),
 x_reserve_per_participant_wei numeric(78,0) NOT NULL CHECK(x_reserve_per_participant_wei>=0),
 observed_pool_wei numeric(78,0) NOT NULL CHECK(observed_pool_wei>=0),
 protected_before_wei numeric(78,0) NOT NULL CHECK(protected_before_wei>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(network,vote_round_id)
);
CREATE TABLE reward_admission_bridge.vote_window_rolling_members_v2 (
 network text NOT NULL,
 vote_round_id bigint NOT NULL,
 invitation_id uuid NOT NULL,
 invite_code text NOT NULL,
 attempt_id bigint,
 legacy_x boolean NOT NULL,
 joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(network,vote_round_id,invitation_id),
 UNIQUE(network,vote_round_id,invite_code),
 FOREIGN KEY(network,vote_round_id) REFERENCES reward_admission_bridge.vote_window_rolling_quotes_v2(network,vote_round_id)
);
ALTER TABLE reward_admission_bridge.vote_window_rolling_quotes_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE reward_admission_bridge.vote_window_rolling_members_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON reward_admission_bridge.vote_window_rolling_quotes_v2, reward_admission_bridge.vote_window_rolling_members_v2
 FROM PUBLIC,anon,authenticated,service_role;

-- Preserve other live members' exact conditional shares until a durable
-- reservation/recovery or terminal/incomplete mission resolution consumes them.
-- Legacy additive X remains protected across the atomic queue -> split handoff.
CREATE OR REPLACE FUNCTION reward_admission_bridge.read_rolling_window_protected_wei_v2(
 p_network text,p_invite_code text DEFAULT NULL
) RETURNS numeric
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog','public','reward_admission_bridge'
AS $function$
 SELECT coalesce(sum(
   CASE
     WHEN qe.id IS NOT NULL AND qe.reserved_amount_wei IS NOT NULL THEN
       CASE WHEN m.legacy_x AND qe.status<>'CANCELLED'
          AND i.reward_status NOT IN ('PAID','FORFEITED')
          AND qe.reservation_basis->>'quoteKind'='vote_window_rolling_v2'
          AND qe.reservation_basis->>'voteRoundId'=m.vote_round_id::text
          AND NOT EXISTS(SELECT 1 FROM public.reward_x_promotion_obligations o
            WHERE o.network=m.network AND o.invite_code=m.invite_code)
          AND NOT EXISTS(SELECT 1 FROM public.reward_x_promotion_split_exemptions e
            WHERE e.queue_entry_id=qe.id AND e.network=m.network)
        THEN q.x_reserve_per_participant_wei ELSE 0 END
     WHEN EXISTS(SELECT 1 FROM public.reward_recovery_settlements s
          WHERE s.network=m.network AND s.invite_code=m.invite_code AND s.state='ACTIVE')
       THEN 0
     WHEN i.id IS NOT NULL AND (
        i.status='CANCELLED' OR i.reward_status IN('FORFEITED','PAID')
        OR i.ineligible_at IS NOT NULL OR i.sybil_status='BLOCKED'
        OR EXISTS(SELECT 1 FROM reward_admission_bridge.mission_two_round_resolution_v1 r
          WHERE r.invitation_id=m.invitation_id AND r.network=m.network
            AND r.dapp_round_id=m.vote_round_id-1 AND NOT r.complete)
        OR EXISTS(SELECT 1 FROM reward_admission_bridge.mission_retry_attempts_v1 a
          WHERE a.id=m.attempt_id AND a.invitation_id=m.invitation_id AND a.network=m.network
            AND a.state='EXPIRED' AND a.expired_at IS NOT NULL
            AND a.vote_window_end_block IS NOT NULL
            AND a.proof_finalized_through_block>=a.vote_window_end_block)
      ) THEN 0
     ELSE q.quote_wei+CASE WHEN m.legacy_x THEN q.x_reserve_per_participant_wei ELSE 0 END
   END),0)::numeric
 FROM reward_admission_bridge.vote_window_rolling_members_v2 m
 JOIN reward_admission_bridge.vote_window_rolling_quotes_v2 q
 USING(network,vote_round_id)
 LEFT JOIN public.invitations i ON i.id=m.invitation_id AND i.activation_network=m.network
 LEFT JOIN public.reward_queue_entries qe ON qe.network=m.network AND qe.invite_code=m.invite_code
 WHERE m.network=p_network AND (p_invite_code IS NULL OR m.invite_code=p_invite_code);
$function$;
REVOKE ALL ON FUNCTION reward_admission_bridge.read_rolling_window_protected_wei_v2(text,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION reward_admission_bridge.read_rolling_window_authorized_quote_v2(
 p_network text,p_invite_code text,p_vote_round_id bigint
) RETURNS numeric
LANGUAGE sql STABLE
SET search_path TO 'pg_catalog','public','reward_admission_bridge'
AS $function$
 SELECT q.quote_wei
 FROM reward_admission_bridge.vote_window_rolling_quotes_v2 q
 JOIN reward_admission_bridge.vote_window_rolling_members_v2 m USING(network,vote_round_id)
 JOIN reward_admission_bridge.read_live_vote_window_members_v2(p_network,p_vote_round_id) live
   ON live.invitation_id=m.invitation_id AND live.invite_code=m.invite_code
   AND live.attempt_id IS NOT DISTINCT FROM m.attempt_id AND live.legacy_x=m.legacy_x
 WHERE q.network=p_network AND q.vote_round_id=p_vote_round_id AND m.invite_code=p_invite_code
   AND EXISTS(SELECT 1 FROM public.read_effective_mission_reward_funding_v1(p_invite_code,p_network) f
     WHERE f.attempt_id IS NOT DISTINCT FROM m.attempt_id
       AND f.reward_cohort_round_id=CASE WHEN m.attempt_id IS NULL THEN p_vote_round_id-1 ELSE p_vote_round_id END
       AND f.reward_funding_allocation_receipt_id IS NOT NULL);
$function$;
REVOKE ALL ON FUNCTION reward_admission_bridge.read_rolling_window_authorized_quote_v2(text,text,bigint)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.read_outstanding_reward_liability(p_network text, p_app_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_veinvite_app_id constant text :=
    '0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e';
  v_network text := lower(btrim(coalesce(p_network,'')));
  v_app_id text := lower(btrim(coalesce(p_app_id,'')));
  v_reserved_existing numeric(78,0) := 0;
  v_legacy_reserved numeric(78,0) := 0;
  v_post_base_promotion numeric(78,0) := 0;

  v_early_held numeric(78,0) := 0;
  v_elastic_contingent numeric(78,0) := 0;
begin
  if v_network not in ('mainnet','testnet','testnet-staging') then
    raise exception 'unsupported network';
  end if;

  if v_app_id<>v_veinvite_app_id then
    raise exception 'reward liability can only target the VeInvite app';
  end if;

  select coalesce(sum(q.reserved_amount_wei),0)
  into v_reserved_existing
  from public.reward_queue_entries q
  where q.network=v_network
    and q.reserved_amount_wei is not null
    and q.status in ('AWAITING_CLAIM','QUEUED','ASSIGNED')
    and not exists (
      select 1
      from public.reward_payouts paid
      where paid.invite_code=q.invite_code
        and paid.status='PAID'
    );

  select coalesce(sum(rp.amount_wei),0)
  into v_legacy_reserved
  from public.reward_payouts rp
  join public.reward_rounds rr on rr.id=rp.round_id
  where rr.network=v_network
    and rr.app_id=v_app_id
    and rp.status in ('PENDING','SENDING','FAILED')
    and not exists (
      select 1
      from public.reward_queue_entries q
      where q.invite_code=rp.invite_code
        and q.reserved_amount_wei is not null
    );

  v_post_base_promotion :=
    public.read_reward_x_promotion_post_base_liability_wei(
      v_network,
      v_app_id
    );

  if v_post_base_promotion<0 then
    raise exception 'REWARD_X_PROMOTION_NEGATIVE_POST_BASE_LIABILITY';
  end if;

  -- A future admission HELD liability is actual physical encumbrance.
  -- Include it in ALL existing base/X signer and reserve readers exactly once.
  select coalesce(sum(h.amount_wei),0) into v_early_held
  from reward_admission_bridge.holds h
  where h.network=v_network and h.app_id=v_app_id and h.status='HELD';
  if v_early_held<0 then raise exception 'ADMISSION_HOLD_CORRUPT'; end if;

  -- Before the first partially settled winner, ring-fence ALL uncommitted
  -- cohort funds, including prospective X options and unfinished claimants.
  -- This is deliberately more restrictive than the current payout estimate.
  v_elastic_contingent :=
    public.read_reward_elastic_contingent_liability_wei_v1(v_network,v_app_id);
  return (
    reward_admission_bridge.read_rolling_window_protected_wei_v2(v_network,NULL) +
    v_elastic_contingent +
    v_early_held +
    v_reserved_existing +
    v_legacy_reserved +
    v_post_base_promotion
  )::text;
end;
$function$;

CREATE OR REPLACE FUNCTION public.read_vote_window_immediate_mode_v1(p_network text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
DECLARE s reward_admission_bridge.vote_window_immediate_settings%rowtype;
BEGIN
 IF p_network NOT IN ('mainnet','testnet','testnet-staging') THEN
   RAISE EXCEPTION 'INVALID_WINDOW_NETWORK';
 END IF;
 SELECT * INTO s FROM reward_admission_bridge.vote_window_immediate_settings WHERE id=1;
 IF NOT FOUND THEN RAISE EXCEPTION 'IMMEDIATE_WINDOW_SETTINGS_MISSING'; END IF;
 RETURN jsonb_build_object('enabled',s.enabled,
   'firstVoteRoundId',s.first_vote_round_id,'lastVoteRoundId',s.last_vote_round_id,
   'rollingFromVoteRoundId',s.rolling_from_vote_round_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.commit_reward_reservation(p_invite_code text, p_network text, p_observed_pool_balance_wei numeric, p_expected_reserved_before_wei numeric, p_amount_wei numeric, p_algorithm_version text, p_quote_snapshot_id bigint, p_finalized_block bigint, p_basis jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_code text := upper(btrim(p_invite_code));
  v_network text := lower(btrim(p_network));
  v_invitation public.invitations%rowtype;
  v_queue public.reward_queue_entries%rowtype;
  v_clearance public.sybil_v2_reward_clearances%rowtype;
  v_existing_settlement public.reward_recovery_settlements%rowtype;
  v_settlement public.reward_recovery_settlements%rowtype;
  v_allocation_receipt public.vebetter_round_allocations%rowtype;
  v_obligation record;
  v_entry_class text;

  v_reserved numeric(78,0) := 0;
  v_elastic_self_escrow numeric(78,0) := 0;
  v_rolling_self_escrow numeric(78,0) := 0;
  v_rolling_cutover bigint;
  v_spendable_wei numeric(78,0) := 0;
  v_legacy_payout_reserved numeric(78,0) := 0;
  v_recovery_balance numeric(78,0) := 0;
  v_offset numeric(78,0) := 0;
  v_net numeric(78,0) := 0;
  v_remaining_offset numeric(78,0) := 0;
  v_take numeric(78,0) := 0;
  v_cohort_committed numeric(78,0) := 0;
  v_expected_cohort_committed numeric(78,0) := 0;
  v_adjustment numeric(78,0) := 0;
  v_budget numeric(78,0) := 0;
  v_completion_block bigint;
  v_completion_tx_index integer;
  v_completion_clause_index integer;
  v_completion_tx_id text;
  v_mainnet_enabled boolean;
  v_emergency_paused boolean;
  v_sybil_v2_enforced boolean := false;
  v_recovery_enabled boolean := false;
  v_now timestamptz := clock_timestamp();
  v_shared_pool_active boolean := false;
  v_basis jsonb;
begin
  if v_code is null or v_code='' then raise exception 'INVITE_CODE_REQUIRED'; end if;
  if v_network not in ('mainnet','testnet','testnet-staging') then raise exception 'UNSUPPORTED_NETWORK'; end if;
  if p_observed_pool_balance_wei is null or p_observed_pool_balance_wei<0 or p_observed_pool_balance_wei<>trunc(p_observed_pool_balance_wei) then raise exception 'INVALID_OBSERVED_POOL_BALANCE'; end if;
  if p_expected_reserved_before_wei is null or p_expected_reserved_before_wei<0 or p_expected_reserved_before_wei<>trunc(p_expected_reserved_before_wei) then raise exception 'INVALID_EXPECTED_RESERVED'; end if;
  if p_amount_wei is null or p_amount_wei<=0 or p_amount_wei<>trunc(p_amount_wei) then raise exception 'INVALID_REWARD_AMOUNT'; end if;
  if p_finalized_block is null or p_finalized_block<0 then raise exception 'INVALID_FINALIZED_BLOCK'; end if;
  if p_algorithm_version is null or length(btrim(p_algorithm_version)) not between 1 and 80 then raise exception 'INVALID_ALGORITHM_VERSION'; end if;
  if p_basis is null or jsonb_typeof(p_basis)<>'object' then raise exception 'INVALID_RESERVATION_BASIS'; end if;

  perform pg_advisory_xact_lock(hashtextextended('veinvite_emergency_reward_pause',0));

  select
    mainnet_funded_rewards_enabled,
    emergency_rewards_paused,
    sybil_v2_enforcement_enabled,
    reward_recovery_enabled
  into
    v_mainnet_enabled,
    v_emergency_paused,
    v_sybil_v2_enforced,
    v_recovery_enabled
  from public.reward_runtime_config
  where id=1;

  if not found then raise exception 'REWARD_RUNTIME_CONFIG_MISSING'; end if;
  select coalesce((select s.enabled from reward_admission_bridge.shared_pool_settings s where s.id=1),false)
    into v_shared_pool_active;
  if p_algorithm_version='shared-pool-v1' and not v_shared_pool_active then
    raise exception 'SHARED_POOL_ALGORITHM_NOT_ENABLED';
  end if;
  if v_emergency_paused then raise exception 'REWARD_RESERVATION_PAUSED'; end if;
  if v_network='mainnet' and not v_mainnet_enabled then raise exception 'REWARD_RESERVATION_DISABLED'; end if;

  -- Preserve the existing global network reservation lock. Recovery also uses
  -- a wallet lock below, always after this lock, so lock ordering is stable.
  perform pg_advisory_xact_lock(
    hashtextextended('veinvite_reward_reservation_' || v_network,0)
  );

  select * into v_invitation
  from public.invitations i
  where i.invite_code=v_code
  for update;

  if not found
     or v_invitation.activation_network<>v_network
     or v_invitation.status<>'COMPLETED'
     or v_invitation.reward_status<>'ELIGIBLE'
     or v_invitation.reward_eligible_at is null
     or v_invitation.sybil_status<>'CLEAR'
     or v_invitation.sybil_checked_at is null
     or v_invitation.impact_sync_complete_at is null
     or v_invitation.inviter_wallet is null
     or v_invitation.invitee_wallet is null
     or v_invitation.eligibility_check_id is null then
    return jsonb_build_object('reserved',false,'reason','NOT_ELIGIBLE');
  end if;

  -- Keep the existing eligibility, emergency-pause, queue, recovery and
  -- security gates. Only the funding context is adapted.
  if exists(select 1 from public.read_effective_mission_reward_funding_v1(v_code,v_network) f
    where f.attempt_id is not null) then
    -- No retired pricing algorithm may reserve a retry against an old cohort.
    if p_algorithm_version IS DISTINCT FROM 'shared-pool-v1' then
      return jsonb_build_object('reserved',false,'reason','RETRY_REQUIRES_SHARED_POOL');
    end if;
    select f.reward_cohort_round_id,f.reward_funding_allocation_receipt_id
    into v_invitation.reward_cohort_round_id,v_invitation.reward_funding_allocation_receipt_id
    from public.read_effective_mission_reward_funding_v1(v_code,v_network) f;
    if v_invitation.reward_cohort_round_id is null
      or v_invitation.reward_funding_allocation_receipt_id is null then
      return jsonb_build_object('reserved',false,'reason','FUNDING_BINDING_MISSING');
    end if;
  end if;

  select c.* into v_clearance
  from public.sybil_v2_reward_clearances c
  join public.sybil_v2_referral_assessments a
    on a.invite_code=c.invite_code
   and a.revision=c.assessment_revision
   and a.state=c.verdict
  where c.invite_code=v_code
    and c.network=v_network
    and c.verdict='CLEAR';

  if v_sybil_v2_enforced and not found then
    return jsonb_build_object('reserved',false,'reason','SYBIL_V2_CLEARANCE_MISSING');
  end if;

  if v_sybil_v2_enforced and exists (
    select 1
    from public.sybil_v2_wallet_restrictions r
    where r.network=v_network
      and r.status='ACTIVE'
      and r.wallet_address in (
        lower(v_invitation.inviter_wallet),
        lower(v_invitation.invitee_wallet)
      )
  ) then
    return jsonb_build_object('reserved',false,'reason','SYBIL_V2_RESTRICTED');
  end if;

  if exists (
    select 1
    from public.reward_reservation_legacy_exclusions x
    where x.invite_code=v_code
  ) then
    return jsonb_build_object('reserved',false,'reason','LEGACY_EXCLUDED');
  end if;

  select * into v_queue
  from public.reward_queue_entries q
  where q.invite_code=v_code
  for update;

  if found then
    if v_queue.reserved_amount_wei is not null then
      return jsonb_build_object(
        'reserved',true,
        'reason','ALREADY_RESERVED',
        'inviteCode',v_queue.invite_code,
        'amountWei',v_queue.reserved_amount_wei::text,
        'reservedAt',v_queue.reserved_at,
        'status',v_queue.status
      );
    end if;
    return jsonb_build_object('reserved',false,'reason','LEGACY_QUEUE_ENTRY');
  end if;

  select * into v_existing_settlement
  from public.reward_recovery_settlements s
  where s.invite_code=v_code
  for update;

  if found then
    return jsonb_build_object(
      'reserved',true,
      'reason','ALREADY_RECOVERY_SETTLED',
      'inviteCode',v_existing_settlement.invite_code,
      'amountWei',v_existing_settlement.net_amount_wei::text,
      'reservedAt',v_existing_settlement.settled_at,
      'status',case
        when v_existing_settlement.net_amount_wei=0 then 'RECOVERY_SETTLED'
        else 'AWAITING_CLAIM'
      end
    );
  end if;

  -- For a retry, the immutable vote transaction determines completion
  -- order. Never select an event from the original mission.
  if exists(select 1 from public.read_effective_mission_reward_funding_v1(v_code,v_network) f
    where f.attempt_id is not null) then
    select f.completion_block,f.completion_tx_index,f.completion_clause_index,f.completion_tx_id
    into v_completion_block,v_completion_tx_index,v_completion_clause_index,v_completion_tx_id
    from public.read_effective_mission_reward_funding_v1(v_code,v_network) f;
    -- A clearance for the original attempt must not authorize a later vote.
    if v_clearance.id is null or v_clearance.evidence_cutoff_block is null
      or v_clearance.evidence_cutoff_block<v_completion_block
      or not public.mission_retry_assessment_is_current_v1(v_code,v_network,v_clearance.assessment_revision) then
      return jsonb_build_object('reserved',false,'reason','RETRY_CLEARANCE_NOT_CURRENT');
    end if;
  else
    select
      e.block_number::bigint,
      e.tx_index::integer,
      e.clause_index::integer,
      lower(e.tx_id)
    into
      v_completion_block,
      v_completion_tx_index,
      v_completion_clause_index,
      v_completion_tx_id
    from public.read_mission_effective_proof_events_v1(v_code,v_network) e
    where e.invite_code=v_code
      and e.network=v_network
      and e.event_type in ('DAPP_REWARD','VOT3_CONVERSION','ALLOCATION_VOTE')
      and e.block_number is not null
      and e.tx_index is not null
      and e.clause_index is not null
    order by e.block_number desc,e.tx_index desc,e.clause_index desc
    limit 1;
  end if;

  if public.original_two_round_resolution_exists_v1(v_code,v_network) AND
     (v_clearance.id IS NULL OR v_clearance.evidence_cutoff_block IS NULL OR v_clearance.evidence_cutoff_block<v_completion_block) then
    return jsonb_build_object('reserved',false,'reason','ORIGINAL_MISSION_CLEARANCE_NOT_CURRENT');
  end if;

  if v_completion_block is null
     or v_completion_tx_index is null
     or v_completion_clause_index is null then
    return jsonb_build_object('reserved',false,'reason','COMPLETION_POSITION_MISSING');
  end if;

  if v_completion_block>p_finalized_block then
    return jsonb_build_object(
      'reserved',false,
      'reason','AWAITING_FINALITY',
      'completionBlock',v_completion_block,
      'finalizedBlock',p_finalized_block
    );
  end if;

  select e.entry_class into v_entry_class
  from public.eligibility_check_events e
  where e.id=v_invitation.eligibility_check_id
    and e.invite_code=v_code
    and e.wallet_address=lower(v_invitation.invitee_wallet)
    and e.network=v_network
    and e.outcome='ELIGIBLE'
    and e.entry_class in ('NEW','RETURNING');

  if v_entry_class not in ('NEW','RETURNING') then
    return jsonb_build_object('reserved',false,'reason','ENTRY_PROOF_MISSING');
  end if;

  -- Rolling policy is authoritative before any net/full recovery settlement.
  -- Only this exact member's immutable gross share can be converted.
  select s.rolling_from_vote_round_id into v_rolling_cutover
  from reward_admission_bridge.vote_window_immediate_settings s where s.id=1;
  if v_rolling_cutover is not null and v_invitation.vote_round_id>=v_rolling_cutover then
    if p_algorithm_version<>'shared-pool-v1'
      or coalesce(p_basis->>'quoteKind','')<>'vote_window_rolling_v2'
      or coalesce(p_basis->>'voteRoundId','')<>v_invitation.vote_round_id::text
      or not exists(select 1 from reward_admission_bridge.vote_window_immediate_settings s
         join reward_admission_bridge.vote_round_close_settings c on c.id=s.id
         where s.id=1 and s.enabled and c.enabled and not c.paused)
    then return jsonb_build_object('reserved',false,'reason','ROLLING_WINDOW_AUTHORITY_REQUIRED'); end if;
    v_rolling_self_escrow:=reward_admission_bridge.read_rolling_window_authorized_quote_v2(
      v_network,v_code,v_invitation.vote_round_id);
    if v_rolling_self_escrow is distinct from p_amount_wei
      or reward_admission_bridge.read_rolling_window_protected_wei_v2(v_network,v_code)<p_amount_wei
    then return jsonb_build_object('reserved',false,'reason','ROLLING_WINDOW_QUOTE_MISMATCH'); end if;
  elsif coalesce(p_basis->>'quoteKind','')='vote_window_rolling_v2' then
    return jsonb_build_object('reserved',false,'reason','ROLLING_WINDOW_NOT_ACTIVATED');
  end if;

  -- Use the single authoritative liability reader so reservation-time pool
  -- protection includes any post-base LIVE X promotion obligation exactly
  -- once. With LIVE disabled this is numerically identical to the legacy
  -- queue + legacy-payout calculation.
  v_reserved := public.read_outstanding_reward_liability(
    v_network,
    '0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e'
  )::numeric;

  if v_reserved<>p_expected_reserved_before_wei then
    return jsonb_build_object(
      'reserved',false,
      'reason','RECALCULATE',
      'reservedExistingWei',v_reserved::text
    );
  end if;

  v_net:=p_amount_wei;

  if v_recovery_enabled then
    if not (p_basis ? 'cohortReservedWei')
       or coalesce(p_basis->>'cohortReservedWei','') !~ '^[0-9]+$' then
      raise exception 'INVALID_EXPECTED_COHORT_COMMITTED';
    end if;

    v_expected_cohort_committed :=
      (p_basis->>'cohortReservedWei')::numeric;

    select * into v_allocation_receipt
    from public.vebetter_round_allocations a
    where a.id=v_invitation.reward_funding_allocation_receipt_id;

    if not found
       or v_allocation_receipt.network<>v_network
       or v_allocation_receipt.vebetter_round_id+1<>
          v_invitation.reward_cohort_round_id then
      raise exception 'REWARD_COHORT_FUNDING_MISMATCH';
    end if;

    v_cohort_committed:=public.read_reward_cohort_committed_wei(
      v_network,
      v_allocation_receipt.app_id,
      v_invitation.reward_cohort_round_id,
      v_allocation_receipt.id
    );

    if v_cohort_committed<>v_expected_cohort_committed then
      return jsonb_build_object(
        'reserved',false,
        'reason','RECALCULATE',
        'cohortCommittedWei',v_cohort_committed::text
      );
    end if;


    perform pg_advisory_xact_lock(
      hashtextextended(
        'veinvite_reward_recovery_' || v_network || '_' ||
        lower(v_invitation.inviter_wallet),
        0
      )
    );

    v_recovery_balance:=public.read_reward_recovery_balance_wei(
      v_network,
      lower(v_invitation.inviter_wallet)
    );
    v_offset:=least(p_amount_wei,v_recovery_balance);
    v_net:=p_amount_wei-v_offset;
  end if;

  -- Preserve the original pool guard for normal users. Recovery users reserve
  -- only the amount that will actually be transferred on-chain.
  -- A future cohort's still-unspent allocation is included in the global
  -- reserved amount. The existing canonical signer must release that SAME
  -- cohort's own escrow for the exact reservation being converted.
  -- All other payouts and older cohorts still use the original guard.
  IF p_algorithm_version='elastic-closed-cohort-v1' THEN
    IF coalesce(p_basis->'elasticClosure'->>'policy','')<>'elastic-closed-cohort-v1'
       OR v_invitation.reward_cohort_round_id IS NULL
       OR v_invitation.reward_funding_allocation_receipt_id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM reward_admission_bridge.elastic_settlement_settings e
         WHERE e.id=1 AND e.enabled AND e.allow_protected_partial_settlement
           AND v_invitation.activated_at>=e.rollout_not_before
       )
       OR NOT EXISTS (
         SELECT 1 FROM public.vebetter_round_allocations a
         JOIN reward_admission_bridge.elastic_settlement_settings e ON e.id=1
         WHERE a.network=v_network
           AND a.app_id='0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e'
           AND a.vebetter_round_id=v_invitation.reward_cohort_round_id
           AND a.observed_at+make_interval(hours=>e.close_grace_hours)
               <=clock_timestamp()
       )
    THEN RAISE EXCEPTION 'ELASTIC_CANONICAL_SELF_ESCROW_AUTHORITY_MISSING';
    END IF;
    v_elastic_self_escrow :=
      public.read_reward_elastic_contingent_scope_liability_wei_v1(
        v_network,
        '0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e',
        v_invitation.reward_cohort_round_id,
        v_invitation.reward_funding_allocation_receipt_id
      );
    IF v_elastic_self_escrow<p_amount_wei THEN
      RETURN jsonb_build_object(
        'reserved',false,'reason','RECALCULATE',
        'remainingOwnEscrowWei',v_elastic_self_escrow::text);
    END IF;
  END IF;
  -- GLOBAL insolvency is never bypassed, even for a future elastic cohort.
  v_spendable_wei:=greatest(
    p_observed_pool_balance_wei-v_reserved+v_elastic_self_escrow+v_rolling_self_escrow,0);
  if p_observed_pool_balance_wei<v_reserved OR v_net>v_spendable_wei then
    return jsonb_build_object(
      'reserved',false,
      'reason','RECALCULATE',
      'reservedExistingWei',v_reserved::text,
      'availableWei',v_spendable_wei::text
    );
  end if;

  v_basis:=p_basis || jsonb_build_object(
    'observedPoolBalanceWei',p_observed_pool_balance_wei::text,
    'reservedBeforeWei',v_reserved::text,
    'finalizedBlock',p_finalized_block,
    'sybilV2Enforced',v_sybil_v2_enforced,
    'sybilClearanceId',case when v_sybil_v2_enforced then v_clearance.id::text else null end,
    'sybilVerdict',case when v_sybil_v2_enforced then v_clearance.verdict else null end,
    'sybilAssessmentRevision',case when v_sybil_v2_enforced then v_clearance.assessment_revision else null end
  );

  if v_offset>0 then
    if v_completion_tx_id is null
       or v_completion_tx_id !~ '^0x[0-9a-f]{64}$' then
      return jsonb_build_object(
        'reserved',false,
        'reason','COMPLETION_TX_ID_MISSING'
      );
    end if;

    -- Gross remains the cohort pricing commitment. Net remains the actual
    -- transfer liability. This keeps same-cohort pricing deterministic while
    -- ensuring withheld value does not occupy the on-chain payout pool.
    select * into v_allocation_receipt
    from public.vebetter_round_allocations a
    where a.id=v_invitation.reward_funding_allocation_receipt_id;

    if not found
       or v_allocation_receipt.network<>v_network
       or v_allocation_receipt.vebetter_round_id+1<>
          v_invitation.reward_cohort_round_id then
      raise exception 'REWARD_COHORT_FUNDING_MISMATCH';
    end if;

    select coalesce(sum(a.amount_wei),0)
    into v_adjustment
    from public.reward_cohort_funding_adjustments a
    where a.network=v_allocation_receipt.network
      and a.app_id=v_allocation_receipt.app_id
      and a.reward_cohort_round_id=v_invitation.reward_cohort_round_id
      and a.allocation_receipt_id=v_allocation_receipt.id;

    v_budget:=public.read_reward_cohort_effective_budget_wei(v_network,v_allocation_receipt.app_id,v_invitation.reward_cohort_round_id,v_allocation_receipt.id);
    v_cohort_committed:=public.read_reward_cohort_committed_wei(
      v_network,
      v_allocation_receipt.app_id,
      v_invitation.reward_cohort_round_id,
      v_allocation_receipt.id
    );

    if p_algorithm_version<>'shared-pool-v1' and v_cohort_committed+p_amount_wei>v_budget then
      return jsonb_build_object(
        'reserved',false,
        'reason','RECALCULATE',
        'cohortCommittedWei',v_cohort_committed::text,
        'cohortBudgetWei',v_budget::text
      );
    end if;

    insert into public.reward_recovery_settlements(
      network,invite_code,recipient_wallet,settlement_kind,state,
      gross_amount_wei,offset_amount_wei,net_amount_wei,sybil_clearance_id,
      completion_block,completion_tx_index,completion_clause_index,completion_tx_id,
      settled_at,updated_at
    ) values (
      v_network,
      v_code,
      lower(v_invitation.inviter_wallet),
      case when v_net=0 then 'FULL_OFFSET' else 'PARTIAL_OFFSET' end,
      'ACTIVE',
      p_amount_wei,
      v_offset,
      v_net,
      case when v_sybil_v2_enforced then v_clearance.id else null end,
      v_completion_block,
      v_completion_tx_index,
      v_completion_clause_index,
      v_completion_tx_id,
      v_now,
      v_now
    )
    returning * into v_settlement;

    v_remaining_offset:=v_offset;

    for v_obligation in
      with consumed as (
        select
          a.obligation_id,
          coalesce(sum(a.amount_wei),0)::numeric as consumed_wei
        from public.reward_recovery_allocations a
        group by a.obligation_id
      )
      select
        o.id,
        greatest(o.amount_wei-coalesce(c.consumed_wei,0),0)::numeric
          as remaining_wei
      from public.reward_recovery_obligations o
      left join consumed c on c.obligation_id=o.id
      where o.network=v_network
        and o.recipient_wallet=lower(v_invitation.inviter_wallet)
        and o.status='ACTIVE'
        and greatest(o.amount_wei-coalesce(c.consumed_wei,0),0)>0
      order by o.created_at,o.id
    loop
      exit when v_remaining_offset<=0;
      v_take:=least(v_remaining_offset,v_obligation.remaining_wei);

      insert into public.reward_recovery_allocations(
        settlement_id,obligation_id,amount_wei
      ) values (
        v_settlement.id,v_obligation.id,v_take
      );

      v_remaining_offset:=v_remaining_offset-v_take;
    end loop;

    if v_remaining_offset<>0 then
      raise exception 'REWARD_RECOVERY_ALLOCATION_MISMATCH';
    end if;

    v_basis:=v_basis || jsonb_build_object(
      'recoverySettlementId',v_settlement.id::text,
      'grossRewardWei',p_amount_wei::text,
      'recoveryOffsetWei',v_offset::text,
      'netPayableWei',v_net::text
    );
  end if;

  if v_net>0 then
    insert into public.reward_queue_entries(
      invite_code,recipient_wallet,eligibility_check_id,entry_class,network,eligible_at,status,
      reserved_amount_wei,reserved_at,reservation_algorithm_version,reservation_quote_snapshot_id,
      reservation_completion_block,reservation_completion_tx_index,reservation_completion_clause_index,
      reservation_basis,sybil_clearance_id
    ) values (
      v_code,
      lower(v_invitation.inviter_wallet),
      v_invitation.eligibility_check_id,
      v_entry_class,
      v_network,
      v_invitation.reward_eligible_at,
      'AWAITING_CLAIM',
      v_net,
      v_now,
      btrim(p_algorithm_version),
      p_quote_snapshot_id,
      v_completion_block,
      v_completion_tx_index,
      v_completion_clause_index,
      v_basis,
      case when v_sybil_v2_enforced then v_clearance.id else null end
    )
    returning * into v_queue;

    return jsonb_build_object(
      'reserved',true,
      'reason',case when v_offset>0 then 'RECOVERY_PARTIAL_RESERVED' else 'RESERVED' end,
      'inviteCode',v_queue.invite_code,
      'amountWei',v_queue.reserved_amount_wei::text,
      'reservedAt',v_queue.reserved_at,
      'status',v_queue.status,
      'completionBlock',v_queue.reservation_completion_block,
      'completionTxIndex',v_queue.reservation_completion_tx_index,
      'completionClauseIndex',v_queue.reservation_completion_clause_index,
      'sybilClearanceId',v_queue.sybil_clearance_id
    );
  end if;

  if v_offset<=0 or v_settlement.id is null then
    raise exception 'REWARD_RECOVERY_FULL_OFFSET_STATE_INVALID';
  end if;

  -- Full offset has no token transfer, queue row, payout or receipt. It still
  -- settles the valid referral, releases the slot and records one bell-only
  -- policy notice.
  update public.invitations i
  set slot_released_at=coalesce(i.slot_released_at,v_now)
  where i.invite_code=v_code
    and i.status='COMPLETED';

  insert into public.invite_notification_history(
    inviter_wallet,recipient_wallet,invite_code,kind,stage,event_at,
    reward_amount_wei,dapp_progress,collapsed_progress,friend_wallet,dedupe_key
  ) values (
    lower(v_invitation.inviter_wallet),
    lower(v_invitation.inviter_wallet),
    v_code,
    'REWARD_ADJUSTED',
    4,
    v_now,
    null,
    null,
    false,
    lower(v_invitation.invitee_wallet),
    'reward-recovery-adjusted:' || v_settlement.id::text
  )
  on conflict (dedupe_key) do nothing;

  return jsonb_build_object(
    'reserved',true,
    'reason','RECOVERY_FULLY_SETTLED',
    'inviteCode',v_code,
    'amountWei','0',
    'reservedAt',v_now,
    'status','RECOVERY_SETTLED',
    'completionBlock',v_completion_block,
    'completionTxIndex',v_completion_tx_index,
    'completionClauseIndex',v_completion_clause_index,
    'sybilClearanceId',case when v_sybil_v2_enforced then v_clearance.id else null end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_vote_round_close_single_reservation_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
DECLARE cfg reward_admission_bridge.vote_round_close_settings%rowtype;
        wcfg reward_admission_bridge.vote_window_immediate_settings%rowtype;
        q reward_admission_bridge.vote_window_fixed_quotes%rowtype;
        vote_round bigint;
        source_round bigint;
        rolling_quote numeric;
BEGIN
 SELECT * INTO cfg FROM reward_admission_bridge.vote_round_close_settings WHERE id=1;
 IF NOT FOUND OR NOT cfg.enabled THEN RETURN NEW; END IF;
 SELECT i.vote_round_id,i.reward_cohort_round_id
   INTO vote_round,source_round
 FROM public.invitations i WHERE i.invite_code=NEW.invite_code
   AND i.activation_network=NEW.network;
 IF vote_round IS NULL OR vote_round<cfg.first_vote_round_id THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.reserved_amount_wei IS NOT NULL
    AND NEW.reserved_amount_wei IS NOT DISTINCT FROM OLD.reserved_amount_wei
    AND NEW.reservation_algorithm_version IS NOT DISTINCT FROM OLD.reservation_algorithm_version
    AND NEW.reservation_basis IS NOT DISTINCT FROM OLD.reservation_basis
 THEN RETURN NEW; END IF;
 IF cfg.paused THEN RAISE EXCEPTION 'VOTE_ROUND_CLOSE_NEW_RESERVATIONS_PAUSED'; END IF;
 SELECT * INTO wcfg FROM reward_admission_bridge.vote_window_immediate_settings WHERE id=1;
 IF wcfg.rolling_from_vote_round_id IS NOT NULL AND vote_round>=wcfg.rolling_from_vote_round_id THEN
   SELECT rq.quote_wei INTO rolling_quote
   FROM reward_admission_bridge.vote_window_rolling_quotes_v2 rq
   JOIN reward_admission_bridge.vote_window_rolling_members_v2 m USING(network,vote_round_id)
   JOIN public.invitations i ON i.id=m.invitation_id AND i.activation_network=m.network
   JOIN LATERAL public.read_effective_mission_reward_funding_v1(i.invite_code,m.network) f
      ON f.attempt_id IS NOT DISTINCT FROM m.attempt_id
   WHERE rq.network=NEW.network AND rq.vote_round_id=vote_round AND m.invite_code=NEW.invite_code
     AND i.invite_code=NEW.invite_code AND i.status='COMPLETED' AND i.reward_status='ELIGIBLE'
     AND f.reward_cohort_round_id=CASE WHEN m.attempt_id IS NULL THEN vote_round-1 ELSE vote_round END;
   -- A partial debt offset changes net, not the immutable gross entitlement.
   -- The canonical writer already inserted the matching recovery settlement.
   IF rolling_quote IS NULL OR NOT wcfg.enabled
      OR NEW.reservation_algorithm_version IS DISTINCT FROM 'shared-pool-v1'
      OR coalesce(NEW.reservation_basis->>'quoteKind','')<>'vote_window_rolling_v2'
      OR coalesce(NEW.reservation_basis->>'voteRoundId','')<>vote_round::text
      OR NEW.reserved_amount_wei IS NULL OR NEW.reserved_amount_wei<=0
      OR NOT (NEW.reserved_amount_wei=rolling_quote OR EXISTS(
         SELECT 1 FROM public.reward_recovery_settlements s
         WHERE s.network=NEW.network AND s.invite_code=NEW.invite_code
           AND s.state='ACTIVE' AND s.gross_amount_wei=rolling_quote
           AND s.net_amount_wei=NEW.reserved_amount_wei
           AND s.id::text=NEW.reservation_basis->>'recoverySettlementId'
      ))
   THEN RAISE EXCEPTION 'ROLLING_WINDOW_UNVERIFIED_QUOTE'; END IF;
   RETURN NEW;
 END IF;
 IF coalesce(NEW.reservation_basis->>'quoteKind','')='vote_window_rolling_v2' THEN
   RAISE EXCEPTION 'ROLLING_WINDOW_NOT_ACTIVATED';
 END IF;
 IF coalesce(NEW.reservation_basis->>'quoteKind','')='vote_window_immediate_v1' THEN
    SELECT * INTO wcfg FROM reward_admission_bridge.vote_window_immediate_settings WHERE id=1;
    SELECT * INTO q FROM reward_admission_bridge.vote_window_fixed_quotes x
      WHERE x.network=NEW.network AND x.vote_round_id=vote_round;
    IF q.vote_round_id IS NULL OR wcfg.id IS NULL OR NOT wcfg.enabled
       OR vote_round NOT BETWEEN wcfg.first_vote_round_id AND wcfg.last_vote_round_id
       OR source_round IS DISTINCT FROM q.source_cohort_round_id
       OR NEW.reservation_algorithm_version IS DISTINCT FROM 'shared-pool-v1'
       OR NEW.reserved_amount_wei IS DISTINCT FROM q.quote_wei
       OR coalesce(NEW.reservation_basis->>'voteRoundId','')<>vote_round::text
       OR coalesce(NEW.reservation_basis->>'participantCount','')<>q.participant_count::text
    THEN RAISE EXCEPTION 'VOTE_WINDOW_UNVERIFIED_IMMEDIATE_QUOTE'; END IF;
    RETURN NEW;
 END IF;
 IF NEW.reserved_amount_wei IS NULL OR NEW.reserved_amount_wei<=0
    OR NEW.reservation_algorithm_version IS DISTINCT FROM 'shared-pool-v1'
    OR coalesce(NEW.reservation_basis->>'roundClosePolicy','')<>'vote-round-close-equal-v1'
    OR coalesce(NEW.reservation_basis->>'quoteKind','')<>'vote_round_close_equal_v1'
    OR coalesce(NEW.reservation_basis->>'voteRoundId','')<>vote_round::text
    OR coalesce(NEW.reservation_basis->>'batchVerifiedCount','') !~ '^[1-9][0-9]*$'
 THEN RAISE EXCEPTION 'VOTE_ROUND_CLOSE_LEGACY_NEW_RESERVATION_BLOCKED'; END IF;
 RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_reward_x_promotion_split()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_queue public.reward_queue_entries%rowtype;
  v_invitation public.invitations%rowtype;
  v_cfg public.reward_runtime_config%rowtype;
  v_expected record;
  v_receipt public.vebetter_round_allocations%rowtype;
  v_budget numeric(78,0) := 0;
  v_committed numeric(78,0) := 0;
begin
  select * into v_cfg
  from public.reward_runtime_config
  where id=1;

  if not found then
    raise exception 'REWARD_RUNTIME_CONFIG_MISSING';
  end if;

  if new.policy_version<>public.reward_x_promotion_policy_for_invitation_v3(new.invite_code) then
    raise exception 'REWARD_X_PROMOTION_POLICY_MISMATCH';
  end if;

  if new.policy_version not in ('x-promotion-additive-v2','x-promotion-withheld-10pct-v3') then
    raise exception 'REWARD_X_PROMOTION_POLICY_UNSUPPORTED';
  end if;

  if new.mode='LIVE' and not v_cfg.reward_x_promotion_enabled then
    raise exception 'REWARD_X_PROMOTION_LIVE_DISABLED';
  end if;

  if new.mode='SHADOW' and not v_cfg.reward_x_promotion_shadow_enabled then
    raise exception 'REWARD_X_PROMOTION_SHADOW_DISABLED';
  end if;

  select * into v_queue
  from public.reward_queue_entries q
  where q.id=new.queue_entry_id;

  if not found
     or v_queue.invite_code<>new.invite_code
     or v_queue.network<>new.network
     or lower(v_queue.recipient_wallet)<>new.recipient_wallet
     or v_queue.reserved_amount_wei is null
     or v_queue.reserved_amount_wei<>new.reservation_amount_wei
     or v_queue.reserved_at is null then
    raise exception 'REWARD_X_PROMOTION_QUEUE_MISMATCH';
  end if;

  if new.mode='SHADOW' and (
    v_cfg.reward_x_promotion_shadow_started_at is null
    or v_queue.reserved_at < v_cfg.reward_x_promotion_shadow_started_at
    or (
      v_cfg.reward_x_promotion_live_started_at is not null
      and v_queue.reserved_at >= v_cfg.reward_x_promotion_live_started_at
    )
  ) then
    raise exception 'REWARD_X_PROMOTION_OUTSIDE_SHADOW_WINDOW';
  end if;

  if new.mode='LIVE' and (
    v_cfg.reward_x_promotion_live_started_at is null
    or v_queue.reserved_at < v_cfg.reward_x_promotion_live_started_at
  ) then
    raise exception 'REWARD_X_PROMOTION_OUTSIDE_LIVE_WINDOW';
  end if;

  select * into v_invitation
  from public.invitations i
  where i.invite_code=new.invite_code;

  if found then
    select f.reward_cohort_round_id,f.reward_funding_allocation_receipt_id
    into v_invitation.reward_cohort_round_id,v_invitation.reward_funding_allocation_receipt_id
    from public.read_effective_mission_reward_funding_v1(new.invite_code,new.network) f;
  end if;

  if not found
     or v_invitation.reward_cohort_round_id is null
     or v_invitation.reward_funding_allocation_receipt_id is null
     or lower(v_invitation.inviter_wallet)<>new.recipient_wallet
     or v_invitation.activation_network<>new.network
     or v_invitation.reward_cohort_round_id<>new.source_reward_cohort_round_id
     or v_invitation.reward_funding_allocation_receipt_id<>new.source_allocation_receipt_id then
    raise exception 'REWARD_X_PROMOTION_SOURCE_MISMATCH';
  end if;

  select * into v_expected
  from public.calculate_reward_x_promotion_for_policy_v3(
    new.reservation_amount_wei,new.policy_version
  );

  if new.base_amount_wei<>v_expected.base_amount_wei
     or new.promotion_amount_wei<>v_expected.promotion_amount_wei
     or new.promotion_rate_bps<>v_expected.promotion_rate_bps
     or new.promotion_cap_wei<>v_expected.promotion_cap_wei then
    raise exception 'REWARD_X_PROMOTION_CALCULATION_MISMATCH';
  end if;

  -- Protect the additional X 10 B3TR physically, but do not apply a
  -- superseded round cap to a shared-pool reservation.
  if new.mode='LIVE' and new.policy_version='x-promotion-additive-v2'
     and v_queue.reservation_algorithm_version='shared-pool-v1' then
    if coalesce(v_queue.reservation_basis->>'poolPolicy','')<>'shared-pool-v1'
       or coalesce(v_queue.reservation_basis->>'observedPoolBalanceWei','') !~ '^[0-9]+$'
       or (v_queue.reservation_basis->>'observedPoolBalanceWei')::numeric <
          public.read_outstanding_reward_liability(
            new.network,
            '0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e'
          )::numeric
          - (CASE WHEN v_queue.reservation_basis->>'quoteKind'='vote_window_rolling_v2' THEN
            least(new.promotion_amount_wei,
              reward_admission_bridge.read_rolling_window_protected_wei_v2(new.network,new.invite_code))
            ELSE 0 END) + new.promotion_amount_wei
    then
      raise exception 'SHARED_POOL_X_BONUS_PHYSICAL_CAPACITY_EXCEEDED';
    end if;
  elsif new.mode='LIVE' and new.policy_version='x-promotion-additive-v2' then
    select * into v_receipt
    from public.vebetter_round_allocations a
    where a.id=new.source_allocation_receipt_id;

    if not found
       or v_receipt.network<>new.network
       or v_receipt.vebetter_round_id+1<>new.source_reward_cohort_round_id then
      raise exception 'REWARD_X_PROMOTION_SOURCE_MISMATCH';
    end if;

    -- The queue row already exists and is included in committed value. The
    -- additive X bonus is not, so reserve it explicitly before promising it.
    v_budget:=public.read_reward_cohort_effective_budget_wei(
      new.network,
      v_receipt.app_id,
      new.source_reward_cohort_round_id,
      new.source_allocation_receipt_id
    );
    v_committed:=public.read_reward_cohort_committed_wei(
      new.network,
      v_receipt.app_id,
      new.source_reward_cohort_round_id,
      new.source_allocation_receipt_id
    );

    if v_committed+new.promotion_amount_wei>v_budget then
      raise exception 'REWARD_X_PROMOTION_BONUS_BUDGET_EXCEEDED';
    end if;
  end if;

  if new.mode='LIVE' and exists (
    select 1
    from public.reward_payouts rp
    where rp.invite_code=new.invite_code
  ) then
    raise exception 'REWARD_X_PROMOTION_SPLIT_TOO_LATE';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.commit_reward_vote_window_rolling_v2(
 p_invite_code text,p_network text,p_observed_pool_balance_wei numeric,
 p_observed_at timestamptz,p_finalized_block bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public','reward_admission_bridge'
AS $function$
DECLARE
 app constant text:='0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e';
 code text:=upper(btrim(coalesce(p_invite_code,'')));
 cfg reward_admission_bridge.vote_round_close_settings%rowtype;
 mode reward_admission_bridge.vote_window_immediate_settings%rowtype;
 xcfg reward_admission_bridge.elastic_settlement_settings%rowtype;
 inv public.invitations%rowtype;
 q reward_admission_bridge.vote_window_rolling_quotes_v2%rowtype;
 candidate record;
 live record;
 members jsonb;
 participant_count bigint;
 legacy_count bigint;
 fixed numeric(78,0);
 amount numeric(78,0);
 x_hold numeric(78,0);
 before_wei numeric(78,0);
 cohort_reserved numeric(78,0);
 basis jsonb;
 result jsonb;
BEGIN
 IF p_network NOT IN ('mainnet','testnet','testnet-staging') OR code !~ '^[A-HJ-NP-Z2-9]{7}$'
    OR p_observed_pool_balance_wei IS NULL OR p_observed_pool_balance_wei<0
    OR p_observed_pool_balance_wei<>trunc(p_observed_pool_balance_wei)
    OR p_observed_at IS NULL OR p_observed_at<clock_timestamp()-interval '120 seconds'
    OR p_observed_at>clock_timestamp()+interval '10 seconds'
    OR p_finalized_block IS NULL OR p_finalized_block<1
 THEN RAISE EXCEPTION 'ROLLING_WINDOW_INVALID_INPUT'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_emergency_reward_pause',0));
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_reward_reservation_'||p_network,0));
 SELECT * INTO cfg FROM reward_admission_bridge.vote_round_close_settings WHERE id=1 FOR SHARE;
 SELECT * INTO mode FROM reward_admission_bridge.vote_window_immediate_settings WHERE id=1 FOR SHARE;
 IF cfg.id IS NULL OR mode.id IS NULL OR NOT cfg.enabled OR cfg.paused OR NOT mode.enabled
    OR mode.rolling_from_vote_round_id IS NULL
 THEN RETURN jsonb_build_object('mode','DISABLED','reason','ROLLING_WINDOW_NOT_ACTIVATED','reserved',false); END IF;
 IF NOT EXISTS(SELECT 1 FROM reward_admission_bridge.shared_pool_settings s WHERE s.id=1 AND s.enabled)
    OR NOT EXISTS(SELECT 1 FROM public.reward_runtime_config r WHERE r.id=1
      AND NOT r.emergency_rewards_paused AND (p_network<>'mainnet' OR r.mainnet_funded_rewards_enabled))
 THEN RETURN jsonb_build_object('mode','BLOCKED','reason','RUNTIME_CLOSED','reserved',false); END IF;
 SELECT * INTO inv FROM public.invitations i WHERE i.invite_code=code AND i.activation_network=p_network FOR UPDATE;
 IF NOT FOUND OR inv.vote_round_id IS NULL OR inv.vote_round_id<mode.rolling_from_vote_round_id
 THEN RETURN jsonb_build_object('mode','BLOCKED','reason','OUTSIDE_ROLLING_POLICY','reserved',false); END IF;
 IF EXISTS(SELECT 1 FROM public.reward_queue_entries qe WHERE qe.network=p_network AND qe.invite_code=code
      AND qe.reserved_amount_wei IS NOT NULL)
    OR EXISTS(SELECT 1 FROM public.reward_recovery_settlements s WHERE s.network=p_network AND s.invite_code=code)
 THEN RETURN jsonb_build_object('mode','ALREADY_RESERVED','count',0,'reserved',true); END IF;
 SELECT * INTO candidate FROM public.read_reward_vote_round_candidates_v1(p_network,inv.vote_round_id) c
 WHERE c.invite_code=code AND c.completion_block<=p_finalized_block;
 IF NOT FOUND THEN RETURN jsonb_build_object('mode','DEFER','reason','AWAIT_CANONICAL_FINAL_EVIDENCE','reserved',false); END IF;
 SELECT * INTO live FROM reward_admission_bridge.read_live_vote_window_members_v2(p_network,inv.vote_round_id) m
 WHERE m.invitation_id=inv.id AND m.invite_code=code;
 IF NOT FOUND OR candidate.reward_cohort_round_id IS DISTINCT FROM
     (CASE WHEN live.attempt_id IS NULL THEN inv.vote_round_id-1 ELSE inv.vote_round_id END)
    OR candidate.reward_funding_allocation_receipt_id IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.read_effective_mission_reward_funding_v1(code,p_network) f
      WHERE f.attempt_id IS NOT DISTINCT FROM live.attempt_id
        AND f.reward_cohort_round_id=candidate.reward_cohort_round_id
        AND f.reward_funding_allocation_receipt_id=candidate.reward_funding_allocation_receipt_id)
 THEN RETURN jsonb_build_object('mode','BLOCKED','reason','CURRENT_ATTEMPT_FUNDING_MISMATCH','reserved',false); END IF;
 IF EXISTS(SELECT 1 FROM reward_admission_bridge.holds h
   WHERE h.network=p_network AND h.invite_code=code AND h.status='HELD')
 THEN RETURN jsonb_build_object('mode','BLOCKED','reason','HELD_ADMISSION_CONFLICT','reserved',false); END IF;
 IF EXISTS(SELECT 1 FROM public.reward_queue_entries qe JOIN public.invitations i ON i.invite_code=qe.invite_code
   WHERE qe.network=p_network AND i.vote_round_id=inv.vote_round_id AND qe.reserved_amount_wei IS NOT NULL
     AND qe.status<>'CANCELLED' AND coalesce(qe.reservation_basis->>'quoteKind','')<>'vote_window_rolling_v2')
 THEN RETURN jsonb_build_object('mode','BLOCKED','reason','MIXED_IMMUTABLE_QUOTE','reserved',false); END IF;

 SELECT * INTO q FROM reward_admission_bridge.vote_window_rolling_quotes_v2 w
 WHERE w.network=p_network AND w.vote_round_id=inv.vote_round_id FOR UPDATE;
 IF NOT FOUND THEN
   SELECT * INTO xcfg FROM reward_admission_bridge.elastic_settlement_settings WHERE id=1;
   IF xcfg.id IS NULL OR xcfg.x_option_reserve_wei IS NULL OR xcfg.x_option_reserve_wei<0
      OR xcfg.min_real_reward_wei IS NULL
   THEN RAISE EXCEPTION 'ROLLING_WINDOW_X_POLICY_MISSING'; END IF;
   -- Snapshot the exact current membership once. Do not re-read a changing
   -- count after pricing; every protected share has a specific member.
   SELECT jsonb_agg(to_jsonb(m)),count(*),count(*) FILTER(WHERE m.legacy_x)
   INTO members,participant_count,legacy_count
   FROM reward_admission_bridge.read_live_vote_window_members_v2(p_network,inv.vote_round_id) m;
   IF participant_count<1 OR participant_count>5000
      OR NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(members) AS m(invitation_id uuid,invite_code text,attempt_id bigint,legacy_x boolean)
         WHERE m.invitation_id=inv.id AND m.invite_code=code AND m.attempt_id IS NOT DISTINCT FROM live.attempt_id)
   THEN RETURN jsonb_build_object('mode','BLOCKED','reason','INVALID_WINDOW_MEMBERSHIP','reserved',false); END IF;
   fixed:=public.read_outstanding_reward_liability(p_network,app)::numeric;
   IF fixed<0 OR fixed>p_observed_pool_balance_wei THEN
      RETURN jsonb_build_object('mode','DEFER','reason','POOL_UNDERFUNDED','reserved',false); END IF;
   amount:=public.calculate_reward_policy_aware_quote_v1(p_observed_pool_balance_wei-fixed,
      participant_count,legacy_count,xcfg.x_option_reserve_wei);
   IF amount<=0 OR amount<xcfg.min_real_reward_wei THEN
      RETURN jsonb_build_object('mode','DEFER','reason','POOL_INSUFFICIENT','reserved',false); END IF;
   INSERT INTO reward_admission_bridge.vote_window_rolling_quotes_v2(
     network,vote_round_id,participant_count,legacy_participant_count,quote_wei,
     x_reserve_per_participant_wei,observed_pool_wei,protected_before_wei)
   VALUES(p_network,inv.vote_round_id,participant_count,legacy_count,amount,
     xcfg.x_option_reserve_wei,p_observed_pool_balance_wei,fixed) RETURNING * INTO q;
   INSERT INTO reward_admission_bridge.vote_window_rolling_members_v2(network,vote_round_id,invitation_id,invite_code,attempt_id,legacy_x)
   SELECT p_network,inv.vote_round_id,m.invitation_id,m.invite_code,m.attempt_id,m.legacy_x
   FROM jsonb_to_recordset(members) AS m(invitation_id uuid,invite_code text,attempt_id bigint,legacy_x boolean);
 ELSE
   -- A valid late-indexed member may join only at the same immutable quote
   -- with genuine additional uncommitted capacity, never stealing another share.
   IF NOT EXISTS(SELECT 1 FROM reward_admission_bridge.vote_window_rolling_members_v2 m
      WHERE m.network=p_network AND m.vote_round_id=inv.vote_round_id AND m.invitation_id=inv.id) THEN
     fixed:=public.read_outstanding_reward_liability(p_network,app)::numeric;
     x_hold:=CASE WHEN live.legacy_x THEN q.x_reserve_per_participant_wei ELSE 0 END;
     IF fixed<0 OR p_observed_pool_balance_wei-fixed<q.quote_wei+x_hold THEN
       RETURN jsonb_build_object('mode','DEFER','reason','LATE_MEMBER_AWAIT_FUNDED_CAPACITY','reserved',false); END IF;
     IF (SELECT count(*) FROM reward_admission_bridge.vote_window_rolling_members_v2 m
        WHERE m.network=p_network AND m.vote_round_id=inv.vote_round_id)>=5000
     THEN RETURN jsonb_build_object('mode','BLOCKED','reason','UNBOUNDED_ACTIVE_COHORT','reserved',false); END IF;
     INSERT INTO reward_admission_bridge.vote_window_rolling_members_v2(network,vote_round_id,invitation_id,invite_code,attempt_id,legacy_x)
     VALUES(p_network,inv.vote_round_id,inv.id,code,live.attempt_id,live.legacy_x);
   END IF;
 END IF;
 IF reward_admission_bridge.read_rolling_window_authorized_quote_v2(p_network,code,inv.vote_round_id)
     IS DISTINCT FROM q.quote_wei THEN RAISE EXCEPTION 'ROLLING_WINDOW_MEMBER_DRIFT'; END IF;
 before_wei:=public.read_outstanding_reward_liability(p_network,app)::numeric;
 IF before_wei>p_observed_pool_balance_wei THEN RAISE EXCEPTION 'ROLLING_WINDOW_PROTECTION_UNDERFUNDED'; END IF;
 cohort_reserved:=public.read_reward_cohort_committed_wei(p_network,app,
    candidate.reward_cohort_round_id,candidate.reward_funding_allocation_receipt_id);
 basis:=jsonb_build_object('quoteKind','vote_window_rolling_v2','poolPolicy','shared-pool-v1',
    'voteRoundId',inv.vote_round_id::text,'participantCount',q.participant_count::text,
    'rewardCohortRoundId',candidate.reward_cohort_round_id::text,
    'fundingAllocationReceiptId',candidate.reward_funding_allocation_receipt_id::text,
    'cohortReservedWei',cohort_reserved::text,'observedPoolBalanceWei',p_observed_pool_balance_wei::text,
    'reservedBeforeWei',before_wei::text,'quoteWei',q.quote_wei::text,
    'xOptionReservedPerEligibleWei',q.x_reserve_per_participant_wei::text,
    'legacyXEligibleCount',q.legacy_participant_count,'observationAt',p_observed_at);
 result:=public.commit_reward_reservation(code,p_network,p_observed_pool_balance_wei,
    before_wei,q.quote_wei,'shared-pool-v1',NULL,p_finalized_block,basis);
 IF result IS NULL OR coalesce((result->>'reserved')::boolean,false) IS NOT TRUE
 THEN RAISE EXCEPTION 'ROLLING_WINDOW_ATOMIC_COMMIT_FAILED:%',coalesce(result->>'reason','UNKNOWN'); END IF;
 -- Preserve full debt-offset settlement (no artificial Claim or payout).
 IF result->>'status'='RECOVERY_SETTLED' THEN
   RETURN jsonb_build_object('mode','IMMEDIATE_RESERVED','count',1,'reserved',true,
      'voteRoundId',inv.vote_round_id,'amountWei','0','status','RECOVERY_SETTLED'); END IF;
 RETURN jsonb_build_object('mode','IMMEDIATE_RESERVED','count',1,'reserved',true,
    'voteRoundId',inv.vote_round_id,'amountWei',result->>'amountWei','status',result->>'status');
END;
$function$;
REVOKE ALL ON FUNCTION public.commit_reward_vote_window_rolling_v2(text,text,numeric,timestamptz,bigint)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.commit_reward_vote_window_rolling_v2(text,text,numeric,timestamptz,bigint) TO service_role;

COMMIT;
