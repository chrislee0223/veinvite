-- Grouped testnet only. Keep old missions and old X posts from being rewarded twice.
-- Reads the existing mission and X tables. Never writes to them.
BEGIN;
DO $guard$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END;
$guard$;

-- An onboarding event must carry the same terms as its review, and a mission already
-- paid under the old policy can only count toward the leader ranking.
CREATE FUNCTION veinvite_multilevel_staging.guard_legacy_mission_v2()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE leader_only boolean:=coalesce((NEW.evidence->>'leaderOnly')::boolean,false); reviewed jsonb;
BEGIN
 SELECT review_packet INTO reviewed FROM veinvite_multilevel_staging.candidate_review_packets
 WHERE network=NEW.network AND policy_version=NEW.policy_version AND round_id=NEW.round_id
   AND wallet=NEW.actor_wallet AND review_packet->>'source'='READ_ONLY_ONBOARDING_CROSSCHECK_V1';
 IF FOUND AND coalesce((reviewed->>'leaderOnly')::boolean,false)<>leader_only
 THEN RAISE EXCEPTION 'MULTILEVEL_MISSION_POLICY_MISMATCH'; END IF;
 IF NOT leader_only AND to_regclass('public.invitations') IS NOT NULL AND EXISTS(
   SELECT FROM public.invitations WHERE activation_network=NEW.network
   AND invitee_wallet=NEW.actor_wallet AND reward_status='PAID')
 THEN RAISE EXCEPTION 'MULTILEVEL_MISSION_ALREADY_PAID'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.guard_legacy_mission_v2()
 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER legacy_mission_guard_v2 BEFORE INSERT ON veinvite_multilevel_staging.verified_events
 FOR EACH ROW WHEN (NEW.event_kind='ONBOARDING')
 EXECUTE FUNCTION veinvite_multilevel_staging.guard_legacy_mission_v2();

-- One X post earns one share reward across both policies. The caller already reports a
-- duplicate as INVALID_POST, so raise the same error as the unique index on offers_v2.
CREATE FUNCTION veinvite_multilevel_staging.guard_legacy_post_v2()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE used boolean:=false;
BEGIN
 IF to_regclass('public.reward_x_promotion_post_submissions') IS NOT NULL THEN
  SELECT EXISTS(SELECT FROM public.reward_x_promotion_post_submissions
   WHERE x_post_id=NEW.post_id AND submission_state<>'INVALID') INTO used;
 END IF;
 IF NOT used AND to_regclass('public.reward_x_promotion_post_verifications') IS NOT NULL THEN
  SELECT EXISTS(SELECT FROM public.reward_x_promotion_post_verifications
   WHERE x_post_id=NEW.post_id AND verification_state<>'INVALID') INTO used;
 END IF;
 -- A payment stays final even if the submission is invalidated afterwards.
 IF NOT used AND to_regclass('public.reward_x_promotion_receipts') IS NOT NULL THEN
  SELECT EXISTS(SELECT FROM public.reward_x_promotion_receipts WHERE x_post_id=NEW.post_id) INTO used;
 END IF;
 IF used THEN RAISE unique_violation USING MESSAGE='X_POST_USED_BY_EARLIER_POLICY'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.guard_legacy_post_v2()
 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER legacy_post_guard_v2 BEFORE UPDATE OF post_id ON veinvite_multilevel_staging.offers_v2
 FOR EACH ROW WHEN (NEW.post_id IS NOT NULL AND NEW.post_id IS DISTINCT FROM OLD.post_id)
 EXECUTE FUNCTION veinvite_multilevel_staging.guard_legacy_post_v2();
COMMIT;
