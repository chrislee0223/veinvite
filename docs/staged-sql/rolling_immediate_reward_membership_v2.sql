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
