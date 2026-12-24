-- Grouped testnet only. Apply after legacy_overlap_preview_v2.
-- Adds the lock shared with reject_five_level_post_v1, so the old and the new reward system
-- cannot accept the same X post at the same moment. The checks are unchanged.
BEGIN;
DO $guard$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END;
$guard$;
CREATE OR REPLACE FUNCTION veinvite_multilevel_staging.guard_legacy_post_v2()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE used boolean:=false;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_x_post_'||NEW.post_id,0));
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
COMMIT;
