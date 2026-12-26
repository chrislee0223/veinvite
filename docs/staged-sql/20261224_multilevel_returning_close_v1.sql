-- NOT APPLIED ANYWHERE. Production change for review. Requires a backup and explicit approval.
-- Apply after 20261224_multilevel_legacy_reward_cutover_v1.sql.
-- From the first block of the first five-level round, RETURNING users cannot start a mission and
-- their unfinished missions can be ended (decisions 58, 69, 70). Has no effect until one row is
-- added to five_level_cutover_v1. NEW missions, granted rewards and Sybil records are not touched.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $preflight$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.prevent_consumed_invitation_cancellation()'::regprocedure)
   IS DISTINCT FROM '9a798f12ec92bba091e18de6fb83190b'
 THEN RAISE EXCEPTION 'RETURNING_CLOSE_SOURCE_DRIFT'; END IF;
END;
$preflight$;

-- One row per ended mission, with the chain evidence the decision was based on.
CREATE TABLE reward_admission_bridge.returning_mission_closures_v1(
 invitation_id uuid PRIMARY KEY REFERENCES public.invitations(id),
 invite_code text NOT NULL,
 network text NOT NULL,
 first_block bigint NOT NULL,
 finalized_block bigint NOT NULL CHECK(finalized_block>=first_block),
 windows jsonb NOT NULL,
 closed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE reward_admission_bridge.returning_mission_closures_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON reward_admission_bridge.returning_mission_closures_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.read_five_level_first_block_v1(p_network text)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT c.first_block FROM reward_admission_bridge.five_level_cutover_v1 c WHERE c.network=p_network;
$$;

CREATE FUNCTION public.is_returning_mission_closed_v1(p_invitation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM reward_admission_bridge.returning_mission_closures_v1 c WHERE c.invitation_id=p_invitation_id);
$$;

-- The checked block becomes the activation block, so this is the same boundary the rewards use.
CREATE FUNCTION public.reject_returning_entry_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $$
BEGIN
 IF public.is_five_level_mission_v1(NEW.network,NEW.checked_block)
 THEN RAISE EXCEPTION 'FIVE_LEVEL_RETURNING_ENTRY_CLOSED'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER ab_reject_returning_entry_v1 BEFORE INSERT ON public.eligibility_check_events
 FOR EACH ROW WHEN (NEW.outcome='ELIGIBLE' AND NEW.entry_class='RETURNING')
 EXECUTE FUNCTION public.reject_returning_entry_v1();

-- A RETURNING mission whose last required step is at or after the boundary was unfinished at the
-- cutover. Keep it open, without an error, until the sweep ends it. The first trigger to run.
CREATE FUNCTION public.hold_late_returning_completion_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $$
BEGIN
 IF public.is_five_level_mission_v1(NEW.activation_network,
    greatest(NEW.apps_completed_block,NEW.vot3_converted_block,NEW.vote_completed_block))
  AND EXISTS(SELECT FROM public.eligibility_check_events e
    WHERE e.id=NEW.eligibility_check_id AND e.entry_class='RETURNING')
 THEN NEW.status:=OLD.status; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER a0_hold_late_returning_completion_v1 BEFORE UPDATE ON public.invitations
 FOR EACH ROW WHEN (NEW.status='COMPLETED' AND OLD.status IS DISTINCT FROM 'COMPLETED')
 EXECUTE FUNCTION public.hold_late_returning_completion_v1();

-- Unchanged except for the third pathway.
CREATE OR REPLACE FUNCTION public.prevent_consumed_invitation_cancellation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF old.status <> 'CANCELLED'
     AND new.status = 'CANCELLED'
     AND old.invitee_wallet IS NOT NULL THEN
    IF NOT (
      -- Pre-existing reviewed Sybil-block cancellation pathway.
      (
        new.sybil_status = 'BLOCKED'
        AND new.sybil_checked_at IS NOT NULL
        AND nullif(btrim(new.sybil_reason), '') IS NOT NULL
        AND old.reward_status <> 'PAID'
        AND new.reward_status <> 'PAID'
        AND NOT EXISTS (
          SELECT 1 FROM public.reward_payouts rp
          WHERE rp.invite_code = new.invite_code AND rp.status = 'PAID'
        )
      )
      OR
      -- New owner-authorized, unfinished v2 invitation release pathway.
      (
        old.referral_link_id IS NOT NULL
        AND old.status = 'ACTIVATING'
        AND new.inviter_released_at IS NOT NULL
        AND old.inviter_released_at IS NULL
        AND new.slot_released_at IS NOT NULL
        AND old.sybil_status NOT IN ('REVIEW', 'BLOCKED')
        AND new.sybil_status = old.sybil_status
        AND old.reward_status IN ('NONE','PENDING')
        AND (
          old.apps_completed < 3 OR NOT old.vot3_converted
          OR NOT old.vote_completed
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.reward_queue_entries q
          WHERE q.invite_code = new.invite_code
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.reward_payouts rp
          WHERE rp.invite_code = new.invite_code
        )
      )
      OR
      -- Returning-user mission ended at the five-level cutover.
      (
        old.status IN ('ACTIVATING','UNDER_REVIEW')
        AND old.reward_status = 'PENDING'
        AND new.sybil_status = old.sybil_status
        AND new.slot_released_at IS NOT NULL
        AND public.is_returning_mission_closed_v1(new.id)
      )
    ) THEN
      RAISE EXCEPTION 'accepted invitation cannot be cancelled';
    END IF;
  END IF;
  RETURN new;
END;
$function$;

-- p_windows holds every mission window that began before the boundary, read from finalized blocks:
-- [{"dappRoundId":1,"startBlock":1,"events":[{"event_type":..,"app_id":..,"block_number":..}]}]
-- The caller holds the invite_evidence_sync lease. Every reason other than CLOSED changes nothing.
CREATE FUNCTION public.close_returning_mission_v1(
 p_network text,p_invite_code text,p_finalized_block bigint,p_windows jsonb
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $$
DECLARE i public.invitations%rowtype; cut bigint; inviter text; expected_start bigint; attempt bigint;
BEGIN
 SELECT c.first_block INTO cut FROM reward_admission_bridge.five_level_cutover_v1 c WHERE c.network=p_network;
 IF cut IS NULL OR p_finalized_block IS NULL OR p_finalized_block<cut THEN RETURN 'BEFORE_CUTOVER'; END IF;
 IF p_windows IS NULL OR jsonb_typeof(p_windows)<>'array' OR jsonb_array_length(p_windows)=0
 THEN RETURN 'PROOF_REQUIRED'; END IF;

 -- Same order as the claim and inviter release functions.
 SELECT lower(x.inviter_wallet) INTO inviter FROM public.invitations x
  WHERE x.invite_code=p_invite_code AND x.activation_network=p_network;
 IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_referral_inviter_'||inviter,0));
 SELECT * INTO i FROM public.invitations x WHERE x.invite_code=p_invite_code
  AND x.activation_network=p_network FOR UPDATE;

 IF public.is_returning_mission_closed_v1(i.id) THEN RETURN 'ALREADY_CLOSED'; END IF;
 IF NOT EXISTS(SELECT FROM public.eligibility_check_events e WHERE e.id=i.eligibility_check_id
   AND e.invite_code=i.invite_code AND e.outcome='ELIGIBLE' AND e.entry_class='RETURNING')
 THEN RETURN 'NOT_RETURNING'; END IF;
 IF i.status NOT IN ('ACTIVATING','UNDER_REVIEW') OR i.reward_status IS DISTINCT FROM 'PENDING'
  OR i.sybil_status='BLOCKED' OR i.slot_released_at IS NOT NULL
 THEN RETURN 'NOT_OPEN'; END IF;
 IF EXISTS(SELECT FROM public.reward_queue_entries q WHERE q.invite_code=i.invite_code)
  OR EXISTS(SELECT FROM public.reward_payouts p WHERE p.invite_code=i.invite_code)
  OR EXISTS(SELECT FROM public.reward_recovery_settlements s WHERE s.invite_code=i.invite_code)
  OR EXISTS(SELECT FROM reward_admission_bridge.holds h WHERE h.network=p_network
    AND h.invite_code=i.invite_code AND h.status IN ('HELD','CONVERTED'))
 THEN RETURN 'REWARD_LOCKED'; END IF;

 -- Protect a mission finished before the boundary, by our own records or by the chain evidence.
 IF (i.apps_completed>=3 AND i.vot3_converted AND i.vote_completed
    AND greatest(i.apps_completed_block,i.vot3_converted_block,i.vote_completed_block)<cut)
  OR EXISTS(SELECT FROM reward_admission_bridge.mission_retry_settlement_bindings_v1 b
    WHERE b.invitation_id=i.id AND b.completion_block<cut)
  OR EXISTS(SELECT FROM jsonb_array_elements(p_windows) w WHERE (
    SELECT count(DISTINCT e->>'app_id') FILTER(WHERE e->>'event_type'='DAPP_REWARD')>=3
     AND bool_or(e->>'event_type'='VOT3_CONVERSION') AND bool_or(e->>'event_type'='ALLOCATION_VOTE')
    FROM jsonb_array_elements(w->'events') e WHERE (e->>'block_number')::bigint<cut))
 THEN RETURN 'COMPLETED_BEFORE_CUTOVER'; END IF;

 -- The evidence must begin with the window this mission is in now.
 SELECT a.id,a.attempt_start_block INTO attempt,expected_start
  FROM reward_admission_bridge.mission_retry_attempts_v1 a
  WHERE a.invitation_id=i.id AND a.network=p_network ORDER BY a.attempt_no DESC LIMIT 1;
 IF attempt IS NULL THEN expected_start:=i.activation_block; END IF;
 IF (p_windows->0->>'startBlock')::bigint IS DISTINCT FROM expected_start
 THEN RETURN 'STALE_PROOF'; END IF;

 INSERT INTO reward_admission_bridge.returning_mission_closures_v1
  (invitation_id,invite_code,network,first_block,finalized_block,windows)
 VALUES(i.id,i.invite_code,p_network,cut,p_finalized_block,p_windows);
 UPDATE public.invitations SET status='CANCELLED',slot_released_at=clock_timestamp() WHERE id=i.id
  RETURNING * INTO i;
 IF i.status IS DISTINCT FROM 'CANCELLED' OR i.reward_status IS DISTINCT FROM 'FORFEITED'
  OR i.slot_released_at IS NULL
 THEN RAISE EXCEPTION 'RETURNING_MISSION_CLOSE_REJECTED'; END IF;
 RETURN 'CLOSED';
END;
$$;

REVOKE ALL ON FUNCTION public.reject_returning_entry_v1(),public.hold_late_returning_completion_v1()
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.read_five_level_first_block_v1(text),public.is_returning_mission_closed_v1(uuid),
 public.close_returning_mission_v1(text,text,bigint,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_five_level_first_block_v1(text),public.is_returning_mission_closed_v1(uuid),
 public.close_returning_mission_v1(text,text,bigint,jsonb) TO service_role;
COMMIT;
