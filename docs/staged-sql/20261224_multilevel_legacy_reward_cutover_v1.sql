-- NOT APPLIED ANYWHERE. Production change for review. Requires a backup and explicit approval.
-- Stops the existing reward system from paying missions that start under the five-level policy,
-- and from accepting an X post already used for a five-level share reward (decisions 6, 19, 91, 92).
-- Has no effect until one row is added to five_level_cutover_v1. Moves no funds and edits no past row.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $preflight$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.authorize_mission_retry_eligibility_v1(text,text,bigint)'::regprocedure)
   IS DISTINCT FROM '79f29594e5ad12f350ee07fa1b304f4c'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='reward_admission_bridge.read_live_vote_window_members_v2(text,bigint)'::regprocedure)
   IS DISTINCT FROM 'c0da62263dc7c924dbd29cefec5278fe'
 THEN RAISE EXCEPTION 'FIVE_LEVEL_CUTOVER_SOURCE_DRIFT'; END IF;
END;
$preflight$;

-- first_block is the first block of the first five-level round. The original start of a mission
-- decides its policy, also after a retry: activation_block never changes once it is set.
CREATE TABLE reward_admission_bridge.five_level_cutover_v1(
 network text PRIMARY KEY CHECK(network IN ('mainnet','testnet','testnet-staging')),
 first_round_id bigint NOT NULL CHECK(first_round_id>0),
 first_block bigint NOT NULL CHECK(first_block>0),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE reward_admission_bridge.five_level_cutover_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON reward_admission_bridge.five_level_cutover_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Refuse a boundary that would change a reward the existing system has already granted.
CREATE FUNCTION reward_admission_bridge.guard_five_level_cutover_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'FIVE_LEVEL_CUTOVER_IMMUTABLE'; END IF;
 -- Wait for running completions and hold new ones until the boundary is visible.
 LOCK TABLE public.invitations IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT FROM public.invitations i WHERE i.activation_network=NEW.network
   AND i.activation_block>=NEW.first_block AND (i.status='COMPLETED' OR i.reward_status IN ('ELIGIBLE','PAID')
    OR EXISTS(SELECT FROM public.reward_queue_entries q WHERE q.invite_code=i.invite_code)))
 THEN RAISE EXCEPTION 'FIVE_LEVEL_CUTOVER_AFTER_COMPLETED_MISSION'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER five_level_cutover_guard BEFORE INSERT OR UPDATE OR DELETE
 ON reward_admission_bridge.five_level_cutover_v1
 FOR EACH ROW EXECUTE FUNCTION reward_admission_bridge.guard_five_level_cutover_v1();

CREATE FUNCTION public.is_five_level_mission_v1(p_network text,p_activation_block bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM reward_admission_bridge.five_level_cutover_v1 c
  WHERE c.network=p_network AND p_activation_block>=c.first_block);
$$;
REVOKE ALL ON FUNCTION reward_admission_bridge.guard_five_level_cutover_v1(),
 public.is_five_level_mission_v1(text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.is_five_level_mission_v1(text,bigint) TO service_role;

-- ELIGIBLE here means every existing mission, identity and Sybil gate has passed. Keep that
-- completion, free the invite slot at once and leave the payment to the new ledger.
CREATE FUNCTION public.hold_five_level_reward_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $$
BEGIN
 IF public.is_five_level_mission_v1(NEW.activation_network,NEW.activation_block) THEN
  NEW.reward_status:='PENDING';
  NEW.reward_eligible_at:=NULL;
  NEW.slot_released_at:=coalesce(NEW.slot_released_at,clock_timestamp());
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.hold_five_level_reward_v1() FROM PUBLIC,anon,authenticated,service_role;
-- Trigger names set the order. On completion this runs after the zz_ gates, which need to see
-- ELIGIBLE. On a later edit it runs before them, so they do not treat it as a new admission.
CREATE TRIGGER zyz_hold_five_level_reward_v1 BEFORE UPDATE ON public.invitations
 FOR EACH ROW WHEN (NEW.reward_status='ELIGIBLE' AND OLD.status='COMPLETED' AND NEW.status='COMPLETED')
 EXECUTE FUNCTION public.hold_five_level_reward_v1();
CREATE TRIGGER zzy_hold_five_level_reward_v1 BEFORE INSERT OR UPDATE ON public.invitations
 FOR EACH ROW WHEN (NEW.reward_status='ELIGIBLE') EXECUTE FUNCTION public.hold_five_level_reward_v1();

-- Last line of defence. Every payout needs a queue entry.
CREATE FUNCTION public.reject_five_level_reservation_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.invitations i WHERE i.invite_code=NEW.invite_code
   AND public.is_five_level_mission_v1(i.activation_network,i.activation_block))
 THEN RAISE EXCEPTION 'FIVE_LEVEL_MISSION_NOT_PAYABLE_HERE'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reject_five_level_reservation_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ab_reject_five_level_reservation_v1 BEFORE INSERT ON public.reward_queue_entries
 FOR EACH ROW EXECUTE FUNCTION public.reject_five_level_reservation_v1();

-- Unchanged except for the five-level result.
CREATE OR REPLACE FUNCTION public.authorize_mission_retry_eligibility_v1(
 p_network text,p_invite_code text,p_expected_revision bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,public,reward_admission_bridge
AS $authorize$
DECLARE i public.invitations%rowtype; s public.sybil_v2_referral_assessments%rowtype;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM reward_admission_bridge.mission_auto_reset_settings_v1 WHERE id=1 AND enabled)
  OR NOT public.sybil_v2_enforcement_enabled()
 THEN RETURN jsonb_build_object('eligible',false,'reason','FEATURE_DISABLED'); END IF;

 -- Same lock ordering as existing assessment and clearance functions.
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_sybil_v2_'||p_invite_code,0));
 SELECT * INTO s FROM public.sybil_v2_referral_assessments
 WHERE invite_code=p_invite_code AND network=p_network FOR UPDATE;
 IF NOT FOUND OR s.revision IS DISTINCT FROM p_expected_revision THEN
  RETURN jsonb_build_object('eligible',false,'reason','STALE_ASSESSMENT'); END IF;
 SELECT * INTO i FROM public.invitations WHERE invite_code=p_invite_code
   AND activation_network=p_network FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('eligible',false,'reason','MISSING'); END IF;
 IF NOT public.mission_retry_assessment_is_current_v1(p_invite_code,p_network,s.revision)
 THEN RETURN jsonb_build_object('eligible',false,'reason','CURRENT_CLEAR_ASSESSMENT_REQUIRED'); END IF;
 IF i.status='COMPLETED' AND i.reward_status='ELIGIBLE' THEN
  RETURN jsonb_build_object('eligible',true,'reused',true); END IF;
 IF i.status IS DISTINCT FROM 'ACTIVATING' OR i.reward_status IS DISTINCT FROM 'PENDING'
   OR i.sybil_status NOT IN ('NOT_CHECKED','CLEAR')
   OR EXISTS(SELECT 1 FROM public.reward_queue_entries q WHERE q.invite_code=i.invite_code)
   OR EXISTS(SELECT 1 FROM public.reward_payouts p WHERE p.invite_code=i.invite_code)
   OR EXISTS(SELECT 1 FROM reward_admission_bridge.holds h WHERE h.network=p_network
       AND h.invite_code=i.invite_code AND h.status='HELD')
 THEN RETURN jsonb_build_object('eligible',false,'reason','INVITATION_PROTECTED'); END IF;

 -- Existing BEFORE triggers recompute identity and prove exact execution order.
 -- A failed eligibility/identity gate rolls the entire statement back.
 BEGIN
  UPDATE public.invitations SET status='COMPLETED',sybil_status='CLEAR',
    sybil_checked_at=clock_timestamp(),sybil_source='SYSTEM',
    sybil_risk_level='NONE',sybil_risk_score=s.risk_score,sybil_reason=NULL
  WHERE id=i.id RETURNING * INTO i;
  -- A verified five-level mission is complete here but is paid only by the new ledger.
  IF i.status='COMPLETED' AND i.sybil_status='CLEAR' AND i.slot_released_at IS NOT NULL
   AND i.reward_status='PENDING' AND public.is_five_level_mission_v1(i.activation_network,i.activation_block)
  THEN RETURN jsonb_build_object('eligible',false,'reason','FIVE_LEVEL_POLICY'); END IF;
  IF i.status IS DISTINCT FROM 'COMPLETED' OR i.reward_status IS DISTINCT FROM 'ELIGIBLE'
   OR i.sybil_status IS DISTINCT FROM 'CLEAR' OR i.reward_eligible_at IS NULL
  THEN RAISE EXCEPTION 'RETRY_EXISTING_ELIGIBILITY_GATE_REJECTED'; END IF;
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM IN ('MISSION_RETRY_CANONICAL_PAYOUT_NOT_ENABLED','RETRY_EXISTING_ELIGIBILITY_GATE_REJECTED')
  THEN RETURN jsonb_build_object('eligible',false,'reason','IDENTITY_OR_ELIGIBILITY_PENDING'); END IF;
  RAISE;
 END;
 RETURN jsonb_build_object('eligible',true,'reused',false);
END;
$authorize$;

-- Unchanged except that five-level missions are left out of the participant count.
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
   -- A five-level mission takes no share of this pool.
   AND NOT public.is_five_level_mission_v1(i.activation_network,i.activation_block)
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

-- The lock pairs with the one taken by the new ledger, so two simultaneous requests cannot
-- both use one post. The message is one the discovery worker already treats as a normal conflict.
CREATE FUNCTION public.reject_five_level_post_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE used boolean:=false;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_x_post_'||NEW.x_post_id,0));
 IF to_regclass('veinvite_multilevel_staging.offers_v2') IS NOT NULL THEN
  EXECUTE 'SELECT EXISTS(SELECT FROM veinvite_multilevel_staging.offers_v2 WHERE post_id=$1)'
   INTO used USING NEW.x_post_id;
 END IF;
 IF used THEN RAISE EXCEPTION 'REWARD_X_PROMOTION_POST_ALREADY_USED'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reject_five_level_post_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ab_reject_five_level_post_v1 BEFORE INSERT ON public.reward_x_promotion_post_submissions
 FOR EACH ROW EXECUTE FUNCTION public.reject_five_level_post_v1();
COMMIT;
