\set ON_ERROR_STOP on
-- Disposable PostgreSQL only, after the existing retry checkpoint and
-- eligibility fixtures. All changes, including function replacements, roll back.
BEGIN;
ALTER TABLE public.invitations
  ADD COLUMN ineligibility_check_id bigint,
  ADD COLUMN identity_link_risk_score integer,
  ADD COLUMN identity_link_reason text;
ALTER TABLE public.sybil_v2_referral_assessments
  ADD COLUMN source text NOT NULL DEFAULT 'SYSTEM';
ALTER TABLE reward_admission_bridge.mission_auto_reset_settings_v1
  ADD COLUMN IF NOT EXISTS two_round_policy_enabled boolean NOT NULL DEFAULT false;
-- This older fixture predates the separate original-mission adapter.
-- The row under test has a real retry binding and never takes that path.
CREATE OR REPLACE FUNCTION reward_admission_bridge.mission_original_entry_round_v1(
  i public.invitations) RETURNS bigint LANGUAGE sql STABLE AS 'SELECT NULL::bigint';
CREATE TABLE public.security_client_wallet_observations (
  client_id bigint NOT NULL, wallet_address text NOT NULL,
  first_seen_at timestamptz NOT NULL, last_seen_at timestamptz NOT NULL
);
-- Load the exact four reviewed production function bodies, not a simulated
-- identity evaluator. Only the production source fingerprint preflight and
-- migration transaction wrapper are omitted for this deliberately fake schema.
\i :continuity_functions
CREATE TRIGGER ab_invitations_security_client_gate
 BEFORE INSERT OR UPDATE OF sybil_status,sybil_source,sybil_checked_at,
   sybil_reason,sybil_risk_level,sybil_risk_score,invitee_wallet,vote_completed_at
 ON public.invitations FOR EACH ROW
 EXECUTE FUNCTION public.enforce_security_client_identity_gate();

DO $continuity$
DECLARE
 r jsonb; i public.invitations%rowtype;
 first_checked timestamptz; first_checkpoint timestamptz;
 checks jsonb:='["HISTORICAL_CHAIN","FUNDING_CHAIN","MISSION_BEHAVIOR","SECURITY_IDENTITY","VEPASSPORT","CHAIN_FINALITY"]';
 proof jsonb;
BEGIN
 UPDATE reward_admission_bridge.mission_auto_reset_settings_v1 SET enabled=true WHERE id=1;
 DELETE FROM public.sybil_v2_referral_assessments WHERE invite_code='EDFW4Y7';
 -- Simulate an initial publication using the existing immutable attempt
 -- ledger. This is test-only; real proof records are never reset by the patch.
 UPDATE public.invitations SET impact_sync_complete_at=NULL, vote_completed=false,
   vote_completed_at=NULL, vote_completed_block=NULL, vote_round_id=NULL,
   identity_link_status='UNKNOWN',identity_link_checked_at=NULL,
   identity_link_policy_version=NULL,identity_link_evidence='{}'
 WHERE invite_code='EDFW4Y7';
 SELECT * INTO i FROM public.invitations WHERE invite_code='EDFW4Y7';
 INSERT INTO public.security_client_wallet_observations VALUES
   (1,lower(i.invitee_wallet),i.activated_at,i.activated_at);
 SELECT public.publish_mission_retry_completion_checkpoint_v1('mainnet','EDFW4Y7',2) INTO r;
 IF r->>'published' IS DISTINCT FROM 'true' OR r->>'reused' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'First canonical publication failed: %',r; END IF;
 SELECT * INTO i FROM public.invitations WHERE invite_code='EDFW4Y7';
 IF i.status<>'ACTIVATING' OR i.reward_status<>'PENDING' OR i.sybil_status<>'NOT_CHECKED'
 OR NOT coalesce(public.security_identity_v2_observation_complete(i.identity_link_status,
      i.identity_link_checked_at,i.vote_completed_at,i.identity_link_policy_version,i.identity_link_evidence),false)
 THEN RAISE EXCEPTION 'Observation was not collected before approval'; END IF;
 first_checkpoint:=i.impact_sync_complete_at;

 -- The exact stalled production shape must resume without rewriting proof.
 UPDATE public.invitations SET identity_link_status='UNKNOWN',identity_link_checked_at=NULL,
   identity_link_policy_version=NULL,identity_link_evidence='{}'
 WHERE invite_code='EDFW4Y7';
 DELETE FROM public.security_client_wallet_observations;
 SELECT public.publish_mission_retry_completion_checkpoint_v1('mainnet','EDFW4Y7',2) INTO r;
 SELECT * INTO i FROM public.invitations WHERE invite_code='EDFW4Y7';
 IF i.identity_link_status<>'UNKNOWN' OR i.reward_status<>'PENDING'
 OR coalesce(public.security_identity_v2_observation_complete(i.identity_link_status,
      i.identity_link_checked_at,i.vote_completed_at,i.identity_link_policy_version,i.identity_link_evidence),false)
 THEN RAISE EXCEPTION 'Missing observation was treated as a pass'; END IF;
 INSERT INTO public.security_client_wallet_observations VALUES
   (1,lower(i.invitee_wallet),i.activated_at,i.activated_at);
 SELECT public.publish_mission_retry_completion_checkpoint_v1('mainnet','EDFW4Y7',2) INTO r;
 SELECT * INTO i FROM public.invitations WHERE invite_code='EDFW4Y7';
 IF r->>'reused' IS DISTINCT FROM 'true' OR i.identity_link_status<>'NO_KNOWN_LINK'
 OR i.impact_sync_complete_at IS DISTINCT FROM first_checkpoint
 OR i.reward_status<>'PENDING' THEN RAISE EXCEPTION 'Stalled checkpoint recovery failed: %',r; END IF;
 first_checked:=i.identity_link_checked_at;
 SELECT public.publish_mission_retry_completion_checkpoint_v1('mainnet','EDFW4Y7',2) INTO r;
 SELECT * INTO i FROM public.invitations WHERE invite_code='EDFW4Y7';
 IF i.identity_link_checked_at IS DISTINCT FROM first_checked
 OR i.impact_sync_complete_at IS DISTINCT FROM first_checkpoint
 THEN RAISE EXCEPTION 'Unchanged replay changed evidence or immutable proof time'; END IF;

 proof:=jsonb_build_object('missionRetryAttemptNo',2,'missionRetryCompletionBlock',4001,
   'missionSecurityIdentity',jsonb_build_object('status',i.identity_link_status,
     'policyVersion',i.identity_link_policy_version,'checkedAt',i.identity_link_checked_at));
 INSERT INTO public.sybil_v2_referral_assessments
   (invite_code,network,state,revision,evidence_cutoff_block,assessed_at,evidence_summary,
    completed_checks,required_checks,risk_score,source)
 VALUES('EDFW4Y7','mainnet','HOLD',7,4100,clock_timestamp(),proof,checks,checks,0,'SYSTEM');
 SELECT public.authorize_mission_retry_eligibility_v1('mainnet','EDFW4Y7',7) INTO r;
 IF r->>'eligible' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'HOLD was admitted'; END IF;
 UPDATE public.sybil_v2_referral_assessments SET state='CLEAR',
   evidence_summary=proof-'missionSecurityIdentity' WHERE invite_code='EDFW4Y7';
 SELECT public.authorize_mission_retry_eligibility_v1('mainnet','EDFW4Y7',7) INTO r;
 IF r->>'eligible' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Unbound assessment admitted'; END IF;
 UPDATE public.sybil_v2_referral_assessments SET evidence_summary=proof,
   completed_checks=checks-'SECURITY_IDENTITY' WHERE invite_code='EDFW4Y7';
 SELECT public.authorize_mission_retry_eligibility_v1('mainnet','EDFW4Y7',7) INTO r;
 IF r->>'eligible' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Incomplete check admitted'; END IF;
 UPDATE public.sybil_v2_referral_assessments SET completed_checks=checks,
   evidence_summary=jsonb_set(proof,'{missionSecurityIdentity,checkedAt}',
     to_jsonb(first_checked-interval '1 second')) WHERE invite_code='EDFW4Y7';
 SELECT public.authorize_mission_retry_eligibility_v1('mainnet','EDFW4Y7',7) INTO r;
 IF r->>'eligible' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Stale evidence admitted'; END IF;
 UPDATE public.sybil_v2_referral_assessments SET evidence_summary=proof WHERE invite_code='EDFW4Y7';

 -- New evidence arrived after the assessment but before the final write.
 -- The real trigger recomputes it; the final guard must reject that race.
 INSERT INTO public.security_client_wallet_observations VALUES
   (1,lower(i.inviter_wallet),clock_timestamp(),clock_timestamp());
 SELECT public.authorize_mission_retry_eligibility_v1('mainnet','EDFW4Y7',7) INTO r;
 IF r->>'eligible' IS DISTINCT FROM 'false'
 OR (SELECT reward_status FROM public.invitations WHERE invite_code='EDFW4Y7')<>'PENDING'
 THEN RAISE EXCEPTION 'Changed identity evidence was admitted: %',r; END IF;
 DELETE FROM public.security_client_wallet_observations WHERE wallet_address=lower(i.inviter_wallet);

 SELECT public.authorize_mission_retry_eligibility_v1('mainnet','EDFW4Y7',7) INTO r;
 IF r->>'eligible' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'Valid current proof did not advance: %',r; END IF;
 IF NOT public.mission_retry_assessment_is_current_v1('EDFW4Y7','mainnet',7)
 THEN RAISE EXCEPTION 'Admission invalidated its own reservation evidence'; END IF;
 SELECT public.authorize_mission_retry_eligibility_v1('mainnet','EDFW4Y7',7) INTO r;
 IF r->>'reused' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'Repeated admission was not idempotent: %',r; END IF;
 IF EXISTS(SELECT 1 FROM public.reward_queue_entries WHERE invite_code='EDFW4Y7')
 OR EXISTS(SELECT 1 FROM public.reward_payouts WHERE invite_code='EDFW4Y7')
 OR (SELECT reward_cohort_round_id FROM public.invitations WHERE invite_code='EDFW4Y7')<>124
 THEN RAISE EXCEPTION 'Admission changed financial authority or original funding'; END IF;
END;
$continuity$;
ROLLBACK;
SELECT 'mission-completion-continuity-qa-pass' AS result;
