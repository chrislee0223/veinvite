-- Mission completion continuity: evidence collection must precede final approval.
-- Existing financial, entry-proof, Sybil, reservation and finality gates remain authoritative.
-- No data backfill, reward transfer, runtime flag or grant change in this migration.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $preflight$
BEGIN
  IF md5(pg_get_functiondef('public.enforce_security_client_identity_gate()'::regprocedure)) IS DISTINCT FROM '1694263e022689f2201807d8d8c07943' THEN
    RAISE EXCEPTION 'MISSION_CONTINUITY_SOURCE_DRIFT: enforce_security_client_identity_gate';
  END IF;
  IF md5(pg_get_functiondef('public.guard_legacy_mission_auto_reset_promotion_v1()'::regprocedure)) IS DISTINCT FROM '6bb5a803a4d95cca98217a293dde5c38' THEN
    RAISE EXCEPTION 'MISSION_CONTINUITY_SOURCE_DRIFT: guard_legacy_mission_auto_reset_promotion_v1';
  END IF;
  IF md5(pg_get_functiondef('public.mission_retry_assessment_is_current_v1(text,text,bigint)'::regprocedure)) IS DISTINCT FROM '1d93cf3321fd0f9ca78b6b6a9e040601' THEN
    RAISE EXCEPTION 'MISSION_CONTINUITY_SOURCE_DRIFT: mission_retry_assessment_is_current_v1';
  END IF;
  IF md5(pg_get_functiondef('public.publish_mission_retry_completion_checkpoint_v1(text,text,integer)'::regprocedure)) IS DISTINCT FROM '155727202d27e91e0d1748d6e43bf577' THEN
    RAISE EXCEPTION 'MISSION_CONTINUITY_SOURCE_DRIFT: publish_mission_retry_completion_checkpoint_v1';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.enforce_security_client_identity_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_invitee text;
  v_inviter text;
  v_observed_client_count integer := 0;
  v_latest_observed_at timestamptz := null;
  v_related_wallet_count integer := 0;
  v_same_inviter_client boolean := false;
  v_related_participant boolean := false;
  v_related_rewarded boolean := false;
  v_status text := 'UNKNOWN';
  v_score integer := 0;
  v_reason text := 'No VeInvite Security Client observation is available for this wallet yet.';
  v_now timestamptz := clock_timestamp();
  v_evidence jsonb := '{}'::jsonb;
  v_new_operator_override boolean := false;
  v_preserved_operator_override boolean := false;
  v_operator_override boolean := false;
  v_vote_changed boolean := false;
  v_forced_new_evidence boolean := false;
begin
  -- Collect identity evidence before the final v2 decision, not only after
  -- legacy CLEAR. The finalized mission checkpoint is evidence, not approval.
  -- Leave existing CLEAR handling and all REVIEW/BLOCKED decisions unchanged.
  if new.invitee_wallet is null
     or (new.sybil_status <> 'CLEAR' and not coalesce(
       public.sybil_v2_enforcement_enabled()
       and new.sybil_status = 'NOT_CHECKED'
       and new.status = 'ACTIVATING'
       and new.reward_status = 'PENDING'
       and new.eligibility_check_id is not null
       and new.ineligible_at is null
       and new.slot_released_at is null
       and new.activation_network is not null
       and new.activation_block is not null
       and new.apps_completed >= 3
       and new.rewards_received >= 3
       and new.apps_completed_at is not null
       and new.vot3_converted is true
       and new.vote_completed is true
       and new.vote_completed_at is not null
       and new.vote_completed_block is not null
       and new.impact_sync_complete_at is not null,
       false
     )) then
    return new;
  end if;

  v_invitee := lower(btrim(new.invitee_wallet));
  v_inviter := lower(btrim(new.inviter_wallet));
  v_forced_new_evidence :=
    coalesce(new.identity_link_evidence ->> 'staleBecause', '') in (
      'NEW_SECURITY_CLIENT_WALLET_MAPPING',
      'RELATED_SECURITY_CLIENT_PARTICIPANT_CHANGED'
    );

  if tg_op = 'UPDATE' then
    v_vote_changed :=
      new.vote_completed_at is distinct from old.vote_completed_at;

    v_new_operator_override :=
      new.sybil_source = 'OPERATOR'
      and (
        new.sybil_status is distinct from old.sybil_status
        or new.sybil_checked_at is distinct from old.sybil_checked_at
        or new.sybil_reason is distinct from old.sybil_reason
        or new.sybil_risk_level is distinct from old.sybil_risk_level
        or new.sybil_risk_score is distinct from old.sybil_risk_score
        or new.sybil_source is distinct from old.sybil_source
      );
  end if;

  with invitee_clients as (
    select distinct o.client_id
    from public.security_client_wallet_observations o
    where o.wallet_address = v_invitee
  ),
  all_client_observations as (
    select o.wallet_address, o.first_seen_at
    from public.security_client_wallet_observations o
    join invitee_clients c on c.client_id = o.client_id
  ),
  related_wallets as (
    select distinct o.wallet_address
    from public.security_client_wallet_observations o
    join invitee_clients c on c.client_id = o.client_id
    where o.wallet_address <> v_invitee
  )
  select
    (select count(*)::integer from invitee_clients),
    (select max(a.first_seen_at) from all_client_observations a),
    (select count(*)::integer from related_wallets),
    coalesce((select bool_or(r.wallet_address = v_inviter) from related_wallets r), false),
    coalesce((
      select bool_or(exists (
        select 1 from public.invitations i
        where lower(btrim(i.invitee_wallet)) = r.wallet_address
          and i.invite_code <> new.invite_code
          and i.eligibility_check_id is not null
          and i.ineligibility_check_id is null
          and i.status in ('ACTIVATING','UNDER_REVIEW','COMPLETED')
      )) from related_wallets r
    ), false),
    coalesce((
      select bool_or(exists (
        select 1 from public.invitations i
        where lower(btrim(i.invitee_wallet)) = r.wallet_address
          and i.invite_code <> new.invite_code
          and (i.reward_status in ('ELIGIBLE','PAID') or i.status = 'COMPLETED')
      )) from related_wallets r
    ), false)
  into
    v_observed_client_count,
    v_latest_observed_at,
    v_related_wallet_count,
    v_same_inviter_client,
    v_related_participant,
    v_related_rewarded;

  if tg_op = 'UPDATE' then
    v_preserved_operator_override :=
      old.identity_link_status = 'OPERATOR_CLEARED'
      and old.identity_link_checked_at is not null
      and not v_forced_new_evidence
      and (
        v_latest_observed_at is null
        or v_latest_observed_at <= old.identity_link_checked_at
      );
  end if;

  v_operator_override := v_new_operator_override or v_preserved_operator_override;

  if v_observed_client_count > 0 then
    v_status := 'NO_KNOWN_LINK';
    v_reason := null;
  end if;

  if v_same_inviter_client then
    v_status := 'REVIEW';
    v_score := 90;
    v_reason := 'Invitee and inviter were observed in the same VeInvite security client.';
  elsif v_related_rewarded then
    v_status := 'REVIEW';
    v_score := 80;
    v_reason := 'The invitee shares a VeInvite security client with another completed or rewarded participant wallet.';
  elsif v_related_participant then
    v_status := 'REVIEW';
    v_score := 60;
    v_reason := 'The invitee shares a VeInvite security client with another active participant wallet.';
  end if;

  v_evidence := jsonb_build_object(
    'observedClientCount', v_observed_client_count,
    'latestObservedAt', v_latest_observed_at,
    'relatedWalletCount', v_related_wallet_count,
    'sameInviterClient', v_same_inviter_client,
    'relatedActiveParticipant', v_related_participant,
    'relatedCompletedOrRewardedParticipant', v_related_rewarded,
    'operatorOverride', v_operator_override,
    'signalFamily', 'SECURITY_CLIENT'
  );

  if v_operator_override and v_status in ('UNKNOWN','REVIEW') then
    new.identity_link_status := 'OPERATOR_CLEARED';
  else
    new.identity_link_status := v_status;
  end if;

  new.identity_link_risk_score := v_score;
  new.identity_link_reason := case
    when new.identity_link_status = 'OPERATOR_CLEARED' and v_new_operator_override
      then 'Operator cleared a security-client identity gate: ' || coalesce(v_reason, 'manual review completed')
    when new.identity_link_status = 'OPERATOR_CLEARED' and v_preserved_operator_override
      then old.identity_link_reason
    else v_reason
  end;
  new.identity_link_checked_at := case
    when v_preserved_operator_override and not v_new_operator_override and not v_vote_changed
      then old.identity_link_checked_at
    -- Replaying an unchanged, completed pending checkpoint is not new
    -- evidence. Do not churn assessment revisions or invalidate an operator
    -- decision merely because an automatic worker revisited the same row.
    when tg_op = 'UPDATE'
      and old.status = 'ACTIVATING'
      and old.reward_status = 'PENDING'
      and new.vote_completed is true
      and new.impact_sync_complete_at is not null
      and (
        (new.status = 'ACTIVATING' and new.reward_status = 'PENDING'
          and new.sybil_status is not distinct from old.sybil_status
          and new.sybil_checked_at is not distinct from old.sybil_checked_at)
        -- The admission UPDATE recomputes the observation. Unchanged evidence
        -- remains the exact assessed snapshot and can authorize reservation.
        or (new.status = 'COMPLETED' and new.sybil_status = 'CLEAR'
          and old.sybil_status in ('NOT_CHECKED','CLEAR'))
      )
      and not v_new_operator_override
      and not v_forced_new_evidence
      and not v_vote_changed
      and old.identity_link_policy_version = 'security_client_v2'
      and old.identity_link_status = new.identity_link_status
      and old.identity_link_evidence = v_evidence
      and old.identity_link_checked_at >= greatest(new.vote_completed_at,new.apps_completed_at)
      then old.identity_link_checked_at
    else v_now
  end;
  new.identity_link_policy_version := 'security_client_v2';
  new.identity_link_evidence := v_evidence;

  -- Legacy/shadow behavior stays unchanged. Once Sybil v2 enforcement is on,
  -- Security Client contributes evidence but does not independently mutate the
  -- referral into legacy REVIEW; the v2 policy combines independent families.
  if v_status = 'REVIEW'
     and not v_operator_override
     and not public.sybil_v2_enforcement_enabled() then
    new.sybil_status := 'REVIEW';
    new.sybil_risk_level := case when v_score >= 80 then 'HIGH' else 'MEDIUM' end;
    new.sybil_risk_score := greatest(coalesce(new.sybil_risk_score,0),v_score);
    new.sybil_reason := v_reason;
    new.sybil_checked_at := v_now;
    new.sybil_source := 'SECURITY_CLIENT';
    if new.status <> 'CANCELLED' then
      new.status := 'UNDER_REVIEW';
    end if;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_legacy_mission_auto_reset_promotion_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
DECLARE revision bigint;
BEGIN
 -- Verified pre-funding entries cannot earn on an unfunded original mission.
 IF ((new.status='COMPLETED' AND old.status IS DISTINCT FROM 'COMPLETED')
      OR (new.reward_status='ELIGIBLE' AND old.reward_status IS DISTINCT FROM 'ELIGIBLE'))
   AND new.reward_cohort_round_id IS NULL
   AND reward_admission_bridge.mission_original_entry_round_v1(new) IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM reward_admission_bridge.mission_retry_attempts_v1 a WHERE a.invitation_id=new.id AND a.network=new.activation_network)
 THEN RAISE EXCEPTION 'LEGACY_MISSION_REQUIRES_RESET_FUNDING'; END IF;
 -- Original pending missions use only the verified N/N+1 receipt.
 IF ((new.status='COMPLETED' AND old.status IS DISTINCT FROM 'COMPLETED')
      OR (new.reward_status='ELIGIBLE' AND old.reward_status IS DISTINCT FROM 'ELIGIBLE'))
   AND new.reward_cohort_round_id IS NOT NULL AND new.eligibility_check_id IS NOT NULL
   AND EXISTS(SELECT 1 FROM reward_admission_bridge.mission_auto_reset_settings_v1 WHERE id=1 AND two_round_policy_enabled)
   AND NOT EXISTS(SELECT 1 FROM reward_admission_bridge.mission_retry_attempts_v1 a
     WHERE a.invitation_id=new.id AND a.network=new.activation_network)
 THEN
  IF NOT EXISTS (
   SELECT 1 FROM reward_admission_bridge.mission_two_round_resolution_v1 r
   WHERE r.invitation_id=new.id AND r.network=new.activation_network
    AND r.dapp_round_id=new.reward_cohort_round_id AND r.complete
    AND new.vote_round_id=r.dapp_round_id+1 AND new.vote_completed IS TRUE
    AND new.apps_completed=3 AND new.vot3_converted IS TRUE
    AND new.apps_completed_block=(SELECT max(x.block_number) FROM jsonb_to_recordset(r.events) AS x(event_type text,block_number bigint) WHERE x.event_type='DAPP_REWARD')
    AND EXISTS(SELECT 1 FROM jsonb_to_recordset(r.events) AS x(event_type text,block_number bigint,block_timestamp timestamptz,tx_id text)
      WHERE x.event_type='ALLOCATION_VOTE' AND x.block_number=new.vote_completed_block AND x.block_timestamp=new.vote_completed_at)
    AND EXISTS(SELECT 1 FROM jsonb_to_recordset(r.events) AS x(event_type text,block_number bigint,tx_id text)
      WHERE x.event_type='VOT3_CONVERSION' AND x.block_number=new.vot3_converted_block AND x.tx_id=new.vot3_conversion_tx_id)
    AND new.sybil_checked_at>=greatest(new.vote_completed_at,new.apps_completed_at)
  ) THEN RAISE EXCEPTION 'ORIGINAL_MISSION_FINALIZED_PROOF_REQUIRED'; END IF;
 END IF;
 -- Only gate a NEW admission, not a later canonical PAID transition.
 IF ((new.status='COMPLETED' AND old.status IS DISTINCT FROM 'COMPLETED')
      OR (new.reward_status='ELIGIBLE' AND old.reward_status IS DISTINCT FROM 'ELIGIBLE'))
  AND EXISTS(SELECT 1 FROM reward_admission_bridge.mission_retry_attempts_v1 a
    WHERE a.invitation_id=new.id AND a.network=new.activation_network)
 THEN
   SELECT s.revision INTO revision FROM public.sybil_v2_referral_assessments s
   WHERE s.invite_code=new.invite_code AND s.network=new.activation_network;
   IF NOT EXISTS(SELECT 1 FROM reward_admission_bridge.mission_auto_reset_settings_v1 WHERE id=1 AND enabled)
    OR NOT public.sybil_v2_enforcement_enabled()
    OR NOT public.mission_retry_assessment_is_current_v1(new.invite_code,new.activation_network,revision)
    OR new.status IS DISTINCT FROM 'COMPLETED' OR new.reward_status IS DISTINCT FROM 'ELIGIBLE'
    OR new.sybil_status IS DISTINCT FROM 'CLEAR'
    -- The existing identity trigger recomputes on admission. If its evidence
    -- changed since the assessed checkpoint, fail closed and assess it again.
    OR new.identity_link_status IS DISTINCT FROM old.identity_link_status
    OR new.identity_link_policy_version IS DISTINCT FROM old.identity_link_policy_version
    OR new.identity_link_evidence IS DISTINCT FROM old.identity_link_evidence
    OR NOT coalesce(public.security_identity_v2_observation_complete(new.identity_link_status,
      new.identity_link_checked_at,new.vote_completed_at,new.identity_link_policy_version,
      new.identity_link_evidence),false)
   THEN RAISE EXCEPTION 'MISSION_RETRY_CANONICAL_PAYOUT_NOT_ENABLED'; END IF;
 END IF;
 -- The immutable payout is already reserved and the slot released at this
 -- point. Require its finalized receipt rather than re-running admission.
 -- This remains enforced even if auto-reset is paused after reservation.
 IF new.reward_status='PAID' AND old.reward_status IS DISTINCT FROM 'PAID'
   AND EXISTS(SELECT 1 FROM reward_admission_bridge.mission_retry_attempts_v1 a
     WHERE a.invitation_id=new.id AND a.network=new.activation_network)
 THEN
   IF NOT EXISTS(
     SELECT 1 FROM public.reward_payouts p
     JOIN public.reward_receipts r ON r.payout_id=p.id AND r.invite_code=p.invite_code
      AND r.recipient_wallet=p.recipient_wallet AND r.tx_id=p.tx_id
      AND r.paid_at=p.paid_at AND r.amount_wei=p.amount_wei
     WHERE p.invite_code=new.invite_code AND p.status='PAID'
       AND p.paid_at IS NOT NULL AND p.tx_id IS NOT NULL
       AND r.network=new.activation_network AND p.recipient_wallet=lower(new.inviter_wallet)
   ) THEN RAISE EXCEPTION 'MISSION_RETRY_FINALIZED_PAID_RECEIPT_REQUIRED'; END IF;
 END IF;
 RETURN new;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mission_retry_assessment_is_current_v1(p_invite_code text, p_network text, p_revision bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
 SELECT EXISTS (
  SELECT 1 FROM public.invitations i
  JOIN reward_admission_bridge.mission_retry_attempts_v1 a
    ON a.invitation_id=i.id AND a.network=i.activation_network AND a.state='ACTIVE'
  JOIN reward_admission_bridge.mission_retry_settlement_bindings_v1 b
    ON b.attempt_id=a.id AND b.invitation_id=i.id AND b.network=a.network
  JOIN public.sybil_v2_referral_assessments s ON s.invite_code=i.invite_code AND s.network=a.network
  JOIN reward_admission_bridge.mission_retry_attempt_events_v1 last_event ON last_event.id=b.completion_event_id
    AND last_event.attempt_id=a.id AND last_event.block_number=b.completion_block
  JOIN reward_admission_bridge.mission_retry_attempt_events_v1 v
    ON v.attempt_id=a.id AND v.event_type='ALLOCATION_VOTE'
  WHERE i.invite_code=p_invite_code AND i.activation_network=p_network
    AND s.revision=p_revision AND s.state='CLEAR'
    AND s.evidence_cutoff_block>=b.completion_block
    AND s.assessed_at>=last_event.block_timestamp
    AND s.evidence_summary->>'missionRetryAttemptNo'=a.attempt_no::text
    AND s.evidence_summary->>'missionRetryCompletionBlock'=b.completion_block::text
    AND '["HISTORICAL_CHAIN","FUNDING_CHAIN","MISSION_BEHAVIOR","SECURITY_IDENTITY","VEPASSPORT","CHAIN_FINALITY"]'::jsonb
       <@ s.completed_checks
    AND s.required_checks<@s.completed_checks
    -- Bind the assessment to the observation actually read by its worker.
    -- A fresh write or changed evidence cannot reuse an older CLEAR.
    AND public.security_identity_v2_observation_complete(
      i.identity_link_status,i.identity_link_checked_at,i.vote_completed_at,
      i.identity_link_policy_version,i.identity_link_evidence) IS TRUE
    AND i.identity_link_checked_at<=s.assessed_at
    AND (
      (s.evidence_summary->'missionSecurityIdentity'->>'status'=i.identity_link_status
       AND s.evidence_summary->'missionSecurityIdentity'->>'policyVersion'=i.identity_link_policy_version
       AND (s.evidence_summary->'missionSecurityIdentity'->>'checkedAt')::timestamptz=i.identity_link_checked_at)
      -- Retain an existing explicit operator decision with a complete,
      -- current observation. A new observation still invalidates it.
      OR (s.source='OPERATOR' AND NOT (s.evidence_summary ? 'missionSecurityIdentity'))
    )
    AND i.vote_completed IS TRUE AND i.vote_round_id=b.completion_round_id
    AND i.vote_completed_block=v.block_number AND i.vote_completed_at=v.block_timestamp
    AND i.impact_sync_complete_at IS NOT NULL
    AND i.sybil_status NOT IN ('REVIEW','BLOCKED')
    AND i.ineligible_at IS NULL AND i.slot_released_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM public.sybil_v2_wallet_restrictions k
     WHERE k.network=p_network AND k.status='ACTIVE'
       AND k.wallet_address IN(lower(i.inviter_wallet),lower(i.invitee_wallet)))
 );
$function$;

CREATE OR REPLACE FUNCTION public.publish_mission_retry_completion_checkpoint_v1(p_network text, p_invite_code text, p_attempt_no integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
DECLARE
 i public.invitations%rowtype;
 a reward_admission_bridge.mission_retry_attempts_v1%rowtype;
 b reward_admission_bridge.mission_retry_settlement_bindings_v1%rowtype;
 d reward_admission_bridge.mission_retry_attempt_events_v1%rowtype;
 c reward_admission_bridge.mission_retry_attempt_events_v1%rowtype;
 v reward_admission_bridge.mission_retry_attempt_events_v1%rowtype;
 last_event reward_admission_bridge.mission_retry_attempt_events_v1%rowtype;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM reward_admission_bridge.mission_auto_reset_settings_v1
   WHERE id=1 AND enabled) THEN
   RETURN jsonb_build_object('published',false,'reason','FEATURE_DISABLED');
 END IF;
 SELECT * INTO i FROM public.invitations WHERE invite_code=p_invite_code
   AND activation_network=p_network FOR UPDATE;
 IF NOT FOUND OR i.status NOT IN('ACTIVATING','UNDER_REVIEW')
    OR i.reward_status<>'PENDING' OR i.sybil_status='BLOCKED'
    OR i.ineligible_at IS NOT NULL OR i.slot_released_at IS NOT NULL
    OR EXISTS(SELECT 1 FROM public.reward_queue_entries q WHERE q.invite_code=i.invite_code)
    OR EXISTS(SELECT 1 FROM public.reward_payouts p WHERE p.invite_code=i.invite_code)
    OR EXISTS(SELECT 1 FROM reward_admission_bridge.holds h WHERE h.invite_code=i.invite_code
        AND h.network=p_network AND h.status='HELD')
 THEN RETURN jsonb_build_object('published',false,'reason','INVITATION_PROTECTED'); END IF;

 SELECT * INTO a FROM reward_admission_bridge.mission_retry_attempts_v1
   WHERE invitation_id=i.id AND network=p_network AND state='ACTIVE' FOR UPDATE;
 IF NOT FOUND OR a.attempt_no IS DISTINCT FROM p_attempt_no THEN
   RETURN jsonb_build_object('published',false,'reason','STALE_ATTEMPT');
 END IF;
 SELECT * INTO b FROM reward_admission_bridge.mission_retry_settlement_bindings_v1
   WHERE attempt_id=a.id AND invitation_id=i.id AND network=p_network;
 IF NOT FOUND OR b.completion_round_id<>a.vote_round_id THEN
   RETURN jsonb_build_object('published',false,'reason','FUNDING_BINDING_MISSING');
 END IF;
 SELECT * INTO d FROM reward_admission_bridge.mission_retry_attempt_events_v1
   WHERE attempt_id=a.id AND event_type='DAPP_REWARD'
   ORDER BY block_number DESC,tx_index DESC,clause_index DESC LIMIT 1;
 SELECT * INTO c FROM reward_admission_bridge.mission_retry_attempt_events_v1
   WHERE attempt_id=a.id AND event_type='VOT3_CONVERSION';
 SELECT * INTO v FROM reward_admission_bridge.mission_retry_attempt_events_v1
   WHERE attempt_id=a.id AND event_type='ALLOCATION_VOTE';
 SELECT * INTO last_event FROM reward_admission_bridge.mission_retry_attempt_events_v1
   WHERE attempt_id=a.id AND event_type IN ('DAPP_REWARD','VOT3_CONVERSION','ALLOCATION_VOTE')
   ORDER BY block_number DESC,tx_index DESC,clause_index DESC LIMIT 1;
 IF d.id IS NULL OR c.id IS NULL OR v.id IS NULL
   OR (SELECT count(*) FROM reward_admission_bridge.mission_retry_attempt_events_v1
      WHERE attempt_id=a.id AND event_type='DAPP_REWARD')<>3
   OR last_event.id IS DISTINCT FROM b.completion_event_id
   OR last_event.block_number IS DISTINCT FROM b.completion_block
   OR last_event.block_number>b.finalized_through_block
   OR v.vote_round_id IS DISTINCT FROM b.completion_round_id
   OR v.block_number>b.finalized_through_block
   OR d.block_number NOT BETWEEN a.attempt_start_block AND a.vote_window_end_block
   OR (v.block_number,v.tx_index,v.clause_index)<=(c.block_number,c.tx_index,c.clause_index)
 THEN RAISE EXCEPTION 'MISSION_RETRY_COMPLETION_CHECKPOINT_INVALID'; END IF;

 -- Never change the original activation/entry/funding binding. The effective
 -- funding accessor already selects the immutable completion-round receipt.
 IF i.apps_completed=3 AND i.apps_completed_block=d.block_number
    AND i.apps_completed_at=d.block_timestamp AND i.vot3_converted
    AND i.vot3_conversion_tx_id=c.tx_id AND i.vot3_converted_block=c.block_number
    AND i.vot3_converted_at=c.block_timestamp AND i.vot3_conversion_amount_wei=c.amount_wei
    AND i.vote_completed AND i.vote_round_id=v.vote_round_id
    AND i.vote_completed_block=v.block_number AND i.vote_completed_at=v.block_timestamp
    AND i.impact_sync_complete_at IS NOT NULL THEN
   -- Keep the immutable completion/funding checkpoint and its timestamps.
   -- Refresh observations through the SAME existing evidence trigger before
   -- the caller assesses this attempt. This also resumes already-stalled rows.
   -- No legacy verdict is manufactured, no reservation or payout is created.
   IF i.status='ACTIVATING' AND i.sybil_status IN ('NOT_CHECKED','CLEAR') THEN
     UPDATE public.invitations SET vote_completed_at=i.vote_completed_at
     WHERE id=i.id RETURNING * INTO i;
     IF i.reward_status IS DISTINCT FROM 'PENDING'
       OR i.status IS DISTINCT FROM 'ACTIVATING'
       OR i.vote_completed IS DISTINCT FROM true THEN
       RAISE EXCEPTION 'MISSION_RETRY_EVIDENCE_REFRESH_REJECTED';
     END IF;
   END IF;
   RETURN jsonb_build_object('published',true,'reused',true,'completionRoundId',v.vote_round_id);
 END IF;
 UPDATE public.invitations
 SET apps_completed=3,rewards_received=greatest(coalesce(i.rewards_received,0),3),
   apps_completed_at=d.block_timestamp,apps_completed_block=d.block_number,
   vot3_converted=true,vot3_converted_at=c.block_timestamp,
   vot3_converted_block=c.block_number,vot3_conversion_tx_id=c.tx_id,
   vot3_conversion_amount_wei=c.amount_wei,
   vote_completed=true,vote_completed_at=v.block_timestamp,
   vote_completed_block=v.block_number,vote_round_id=v.vote_round_id,
   impact_last_synced_block=greatest(coalesce(i.impact_last_synced_block,0),b.finalized_through_block),
   impact_last_synced_at=clock_timestamp(),impact_sync_complete_at=clock_timestamp()
 WHERE id=i.id RETURNING * INTO i;
 IF i.reward_status IS DISTINCT FROM 'PENDING'
    OR i.status NOT IN('ACTIVATING','UNDER_REVIEW')
    OR i.vote_completed IS DISTINCT FROM true
    OR i.vote_round_id IS DISTINCT FROM v.vote_round_id
    OR i.vote_completed_block IS DISTINCT FROM v.block_number
    OR i.vot3_converted IS DISTINCT FROM true
    OR i.apps_completed IS DISTINCT FROM 3 THEN
   RAISE EXCEPTION 'MISSION_RETRY_CANONICAL_CHECKPOINT_REJECTED';
 END IF;
 RETURN jsonb_build_object('published',true,'reused',false,'completionRoundId',v.vote_round_id);
END;
$function$;

COMMIT;
