// Runs the exact deployed trigger and function bodies from the migrations against synthetic missions.
// Creates and drops its own database. Never point it at a real server.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';

/** A new local database holding the parts of the existing reward system that the cutover touches. */
export function createLegacyShell(db){
assert.ok(['localhost','127.0.0.1'].includes(process.env.PGHOST??''),'local disposable server only');
assert.equal(process.env.PGPASSWORD,'disposable');
const root=new URL('../../',import.meta.url);
const run=(input,name=db)=>execFileSync('psql',['-qAtX','-v','ON_ERROR_STOP=1','-d',name],
  {input,encoding:'utf8',timeout:60000,stdio:['pipe','pipe','inherit']}).trim();

// Later migrations replace earlier definitions, as they do in production.
const bodies=new Map();
const folder=new URL('supabase/migrations/',root);
for(const file of readdirSync(folder).filter(f=>f.endsWith('.sql')).sort()){
  const sql=readFileSync(new URL(file,folder),'utf8');
  for(const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([\w.]+)\s*\(.*?\)\s*returns.*?(\$\w*\$).*?\2/gis))
    bodies.set(m[1].toLowerCase().replace(/^public\./,''),m[0]);
}
const real=name=>{assert.ok(bodies.has(name),name);return bodies.get(name)+';';};

run(`DROP DATABASE IF EXISTS ${db};`,'postgres');
run(`CREATE DATABASE ${db};`,'postgres');
run(`DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname=r) THEN EXECUTE 'CREATE ROLE '||r; END IF; END LOOP; END $$;
CREATE SCHEMA reward_admission_bridge;
CREATE TABLE public.invitations(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invite_code text UNIQUE,inviter_wallet text,invitee_wallet text,
  status text,reward_status text,reward_paid_at timestamptz,reward_eligible_at timestamptz,
  apps_completed integer,rewards_received integer,apps_completed_at timestamptz,apps_completed_block bigint,
  vote_completed boolean,vote_completed_at timestamptz,vote_completed_block bigint,vote_round_id bigint,
  activated_at timestamptz,activation_block bigint,activation_network text,eligibility_check_id bigint,
  impact_sync_complete_at timestamptz,vot3_converted boolean,vot3_converted_at timestamptz,vot3_converted_block bigint,
  vot3_conversion_tx_id text,vot3_conversion_amount_wei text,ineligible_at timestamptz,slot_released_at timestamptz,
  sybil_status text,sybil_risk_level text,sybil_risk_score integer,sybil_reason text,sybil_checked_at timestamptz,
  sybil_source text,reward_cohort_round_id bigint,operator_note text,identity_link_status text,
  identity_link_checked_at timestamptz,identity_link_policy_version text,identity_link_evidence jsonb,
  referral_link_id uuid,inviter_released_at timestamptz);
CREATE TABLE public.reward_payouts(id bigint,invite_code text,status text,tx_id text,paid_at timestamptz,recipient_wallet text,amount_wei text);
CREATE TABLE public.reward_receipts(payout_id bigint,invite_code text,recipient_wallet text,tx_id text,paid_at timestamptz,amount_wei text);
CREATE TABLE public.reward_queue_entries(id bigserial,network text,invite_code text,sybil_clearance_id bigint,status text);
CREATE TABLE public.sybil_v2_reward_clearances(id bigint,invite_code text);
CREATE TABLE public.reward_recovery_settlements(invite_code text);
CREATE TABLE public.reward_reservation_legacy_exclusions(invite_code text);
CREATE TABLE public.sybil_v2_referral_assessments(invite_code text,network text,revision bigint,risk_score integer);
CREATE TABLE public.eligibility_check_events(id bigint,invite_code text,wallet_address text,network text,outcome text,entry_class text,checked_block bigint);
CREATE TABLE public.qa_events(invite_code text,network text,wallet_address text,app_id text,event_type text,block_number bigint,
  block_timestamp timestamptz,tx_id text,tx_index integer,clause_index integer,amount_wei text,vote_round_id bigint);
CREATE TABLE public.reward_x_promotion_post_submissions(x_post_id text);
CREATE TABLE reward_admission_bridge.holds(network text,invite_code text,status text);
CREATE TABLE reward_admission_bridge.mission_auto_reset_settings_v1(id integer,enabled boolean,two_round_policy_enabled boolean);
INSERT INTO reward_admission_bridge.mission_auto_reset_settings_v1 VALUES(1,true,false);
CREATE TABLE reward_admission_bridge.mission_retry_attempts_v1(id bigint,invitation_id uuid,network text,state text,
  dapp_round_id bigint,vote_round_id bigint,attempt_no integer,attempt_start_block bigint);
CREATE TABLE reward_admission_bridge.mission_retry_settlement_bindings_v1(invitation_id uuid,completion_block bigint);
CREATE TABLE reward_admission_bridge.mission_two_round_resolution_v1(invitation_id uuid,network text,dapp_round_id bigint,complete boolean,events jsonb);
-- Answers of the neighbouring services. Identity can be switched to fail.
CREATE TABLE public.qa_identity(ok boolean); INSERT INTO public.qa_identity VALUES(true);
CREATE FUNCTION public.read_mission_effective_proof_events_v1(text,text) RETURNS SETOF public.qa_events
  LANGUAGE sql STABLE AS 'SELECT * FROM public.qa_events WHERE invite_code=$1 AND network=$2';
CREATE FUNCTION public.sybil_v2_enforcement_enabled() RETURNS boolean LANGUAGE sql AS 'SELECT true';
CREATE FUNCTION public.mission_retry_assessment_is_current_v1(text,text,bigint) RETURNS boolean LANGUAGE sql AS 'SELECT true';
CREATE FUNCTION public.security_identity_v2_observation_complete(text,timestamptz,timestamptz,text,jsonb)
  RETURNS boolean LANGUAGE sql STABLE AS 'SELECT ok FROM public.qa_identity';
CREATE FUNCTION public.security_identity_reward_gate_passes(text,timestamptz,timestamptz,text,jsonb)
  RETURNS boolean LANGUAGE sql STABLE AS 'SELECT ok FROM public.qa_identity';
CREATE FUNCTION public.reward_x_promotion_policy_for_invitation_v3(text) RETURNS text LANGUAGE sql AS 'SELECT NULL::text';
CREATE FUNCTION reward_admission_bridge.mission_original_entry_round_v1(public.invitations) RETURNS bigint LANGUAGE sql AS 'SELECT NULL::bigint';
`+['sync_invitation_reward_eligibility','enforce_invitation_identity_reward_gate','enforce_invitation_execution_order',
  'guard_legacy_mission_auto_reset_promotion_v1','freeze_v2_claim_ready_invitation_authority',
  'prevent_consumed_invitation_cancellation','authorize_mission_retry_eligibility_v1','reward_admission_bridge.read_live_vote_window_members_v2'].map(real).join('\n')+`
CREATE TRIGGER invitations_prevent_consumed_cancel BEFORE UPDATE OF status ON public.invitations FOR EACH ROW EXECUTE FUNCTION public.prevent_consumed_invitation_cancellation();
CREATE TRIGGER invitations_sync_reward_eligibility BEFORE INSERT OR UPDATE ON public.invitations FOR EACH ROW EXECUTE FUNCTION public.sync_invitation_reward_eligibility();
CREATE TRIGGER zy_invitations_identity_reward_gate BEFORE INSERT OR UPDATE ON public.invitations FOR EACH ROW EXECUTE FUNCTION public.enforce_invitation_identity_reward_gate();
CREATE TRIGGER zz_guard_legacy_mission_auto_reset_promotion_v1 BEFORE UPDATE ON public.invitations FOR EACH ROW EXECUTE FUNCTION public.guard_legacy_mission_auto_reset_promotion_v1();
CREATE TRIGGER zz_invitations_enforce_execution_order BEFORE INSERT OR UPDATE ON public.invitations FOR EACH ROW EXECUTE FUNCTION public.enforce_invitation_execution_order();
CREATE TRIGGER zzzz_invitations_freeze_v2_claim_authority BEFORE UPDATE ON public.invitations FOR EACH ROW EXECUTE FUNCTION public.freeze_v2_claim_ready_invitation_authority();

-- A mission with every proof present, waiting only for the final decision.
CREATE FUNCTION public.qa_mission(code text,start_block bigint,retry boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE w text:='0x'||substr(md5(code)||md5(code),1,40); tx text:='0x'||repeat('a',64); t timestamptz:=now()-interval '2 hours'; k uuid;
BEGIN
 INSERT INTO public.eligibility_check_events VALUES(start_block,code,w,'mainnet','ELIGIBLE','NEW',start_block);
 INSERT INTO public.qa_events SELECT code,'mainnet',w,'app'||n,'DAPP_REWARD',start_block+n,t,tx,n,0,'1',NULL FROM generate_series(1,3) n;
 INSERT INTO public.qa_events VALUES(code,'mainnet',w,NULL,'VOT3_CONVERSION',start_block+4,t,tx,1,0,'5',NULL),
  (code,'mainnet',w,NULL,'ALLOCATION_VOTE',start_block+5,t,tx,1,0,NULL,130);
 INSERT INTO public.invitations(invite_code,inviter_wallet,invitee_wallet,status,sybil_status,activated_at,activation_block,activation_network,
  eligibility_check_id,apps_completed,rewards_received,apps_completed_at,apps_completed_block,vot3_converted,vot3_converted_at,vot3_converted_block,
  vot3_conversion_tx_id,vot3_conversion_amount_wei,vote_completed,vote_completed_at,vote_completed_block,vote_round_id,impact_sync_complete_at,reward_cohort_round_id)
 VALUES(code,'0x'||repeat('9',40),w,'ACTIVATING','NOT_CHECKED',t,start_block,'mainnet',start_block,3,3,t,start_block+3,true,t,start_block+4,tx,'5',
  true,t,start_block+5,130,t,129) RETURNING id INTO k;
 INSERT INTO public.sybil_v2_referral_assessments VALUES(code,'mainnet',1,0);
 IF retry THEN INSERT INTO reward_admission_bridge.mission_retry_attempts_v1 VALUES(start_block,k,'mainnet','ACTIVE',129,130,1,start_block); END IF;
END $$;
CREATE FUNCTION public.qa_complete(code text) RETURNS text LANGUAGE sql AS $$
 UPDATE public.invitations SET status='COMPLETED',sybil_status='CLEAR',sybil_checked_at=now() WHERE invite_code=code
 RETURNING concat_ws('|',status,reward_status,reward_eligible_at IS NOT NULL,slot_released_at IS NOT NULL); $$;
CREATE FUNCTION public.qa_state(code text) RETURNS text LANGUAGE sql AS $$
 SELECT concat_ws('|',status,reward_status,reward_eligible_at IS NOT NULL,slot_released_at IS NOT NULL) FROM public.invitations WHERE invite_code=code; $$;`);
return {run,real,root};
}
