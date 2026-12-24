// Runs the exact deployed trigger and function bodies from the migrations against synthetic missions.
// Creates and drops its own database. Never point it at a real server.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {createInterface} from 'node:readline';

assert.ok(['localhost','127.0.0.1'].includes(process.env.PGHOST??''),'local disposable server only');
assert.equal(process.env.PGPASSWORD,'disposable');
const db='five_level_cutover_qa',root=new URL('../',import.meta.url);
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

const migration=readFileSync(new URL('docs/staged-sql/20261224_multilevel_legacy_reward_cutover_v1.sql',root),'utf8');
const refuses=(sql,reason)=>run(`DO $t$ BEGIN BEGIN ${sql}; RAISE EXCEPTION 'ACCEPTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'${reason}' THEN RAISE; END IF; END; END $t$;`);
const authorize=code=>JSON.parse(run(`SELECT public.authorize_mission_retry_eligibility_v1('mainnet','${code}',1);`));
const live=()=>run("SELECT string_agg(invite_code,',' ORDER BY invite_code) FROM reward_admission_bridge.read_live_vote_window_members_v2('mainnet',130);");
const PAYABLE='COMPLETED|ELIGIBLE|t|f',HELD='COMPLETED|PENDING|f|t';

// The deployed behaviour first, then the same missions with the change installed but not switched on.
run("SELECT public.qa_mission('BASE',100,false),public.qa_mission('BASERTRY',200,true);");
assert.equal(run("SELECT public.qa_complete('BASE');"),PAYABLE);
assert.deepEqual(authorize('BASERTRY'),{eligible:true,reused:false});
run(migration);
run("SELECT public.qa_mission('IDLE',300,false),public.qa_mission('IDLERTRY',400,true);");
assert.equal(run("SELECT public.qa_complete('IDLE');"),PAYABLE);
assert.deepEqual(authorize('IDLERTRY'),{eligible:true,reused:false});
assert.equal(live(),'BASE,BASERTRY,IDLE,IDLERTRY');
console.log('Verified no change before the cutover is recorded');

// Pending missions on both sides of the boundary, block 1000.
run(`SELECT public.qa_mission('OLD',999,false),public.qa_mission('OLDRTRY',900,true),
  public.qa_mission('NEW',1000,false),public.qa_mission('NEWRTRY',1100,true),public.qa_mission('NEWBAD',1200,false);`);
refuses("INSERT INTO reward_admission_bridge.five_level_cutover_v1 VALUES('mainnet',129,300)",'FIVE_LEVEL_CUTOVER_AFTER_COMPLETED_MISSION');
run("INSERT INTO reward_admission_bridge.five_level_cutover_v1 VALUES('mainnet',129,1000);");
for(const change of ['UPDATE reward_admission_bridge.five_level_cutover_v1 SET first_block=1','DELETE FROM reward_admission_bridge.five_level_cutover_v1'])
  refuses(change,'FIVE_LEVEL_CUTOVER_IMMUTABLE');
assert.equal(live(),'BASE,BASERTRY,IDLE,IDLERTRY,OLD,OLDRTRY','new missions must not dilute the old pool');

// Existing missions keep their reward, including one completed after the boundary or on a retry.
assert.equal(run("SELECT public.qa_complete('OLD');"),PAYABLE);
assert.deepEqual(authorize('OLDRTRY'),{eligible:true,reused:false});
run("INSERT INTO public.reward_queue_entries(network,invite_code,status) VALUES('mainnet','OLD','AWAITING_CLAIM');");
run("UPDATE public.invitations SET operator_note='seen' WHERE invite_code='OLD';");
assert.equal(run("SELECT public.qa_state('OLD');"),PAYABLE);

// New missions complete and free their slot, but the existing system cannot pay them.
assert.equal(run("SELECT public.qa_complete('NEW');"),HELD);
assert.deepEqual(authorize('NEWRTRY'),{eligible:false,reason:'FIVE_LEVEL_POLICY'});
assert.equal(run("SELECT public.qa_state('NEWRTRY');"),HELD);
const released=run("SELECT slot_released_at FROM public.invitations WHERE invite_code='NEW';");
run("UPDATE public.invitations SET operator_note='seen' WHERE activation_block>=1000 AND status='COMPLETED';");
assert.equal(run("SELECT public.qa_state('NEW')||' '||public.qa_state('NEWRTRY');"),HELD+' '+HELD);
assert.equal(run("SELECT slot_released_at FROM public.invitations WHERE invite_code='NEW';"),released);
for(const code of ['NEW','NEWRTRY'])
  refuses(`INSERT INTO public.reward_queue_entries(network,invite_code,status) VALUES('mainnet','${code}','AWAITING_CLAIM')`,'FIVE_LEVEL_MISSION_NOT_PAYABLE_HERE');
// A mission that fails verification keeps its slot, as before.
run("UPDATE public.qa_identity SET ok=false;");
assert.equal(run("SELECT public.qa_complete('NEWBAD');"),'COMPLETED|PENDING|f|f');
run("UPDATE public.qa_identity SET ok=true;");
assert.equal(run("UPDATE public.invitations SET operator_note='recheck' WHERE invite_code='NEWBAD'; SELECT public.qa_state('NEWBAD');"),HELD);
console.log('Verified old missions stay payable and new missions are left to the new ledger');

// X posts, with and without the new ledger, then both systems at the same moment.
run("INSERT INTO public.reward_x_promotion_post_submissions VALUES('1');");
run("CREATE SCHEMA veinvite_multilevel_staging; CREATE TABLE veinvite_multilevel_staging.offers_v2(post_id text); INSERT INTO veinvite_multilevel_staging.offers_v2 VALUES('2');");
refuses("INSERT INTO public.reward_x_promotion_post_submissions VALUES('2')",'REWARD_X_PROMOTION_POST_ALREADY_USED');
run("INSERT INTO public.reward_x_promotion_post_submissions VALUES('3');");
const other=spawn('psql',['-qAtX','-v','ON_ERROR_STOP=1','-d',db],{stdio:['pipe','pipe','inherit'],timeout:15000});
const lines=createInterface({input:other.stdout});
try{
  other.stdin.write("BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('veinvite_x_post_4',0)); INSERT INTO veinvite_multilevel_staging.offers_v2 VALUES('4'); SELECT 'held';\n");
  for await(const line of lines) if(line==='held') break;
  const late=spawn('psql',['-qAtX','-d',db,'-c',"INSERT INTO public.reward_x_promotion_post_submissions VALUES('4')"],{stdio:['ignore','ignore','pipe'],timeout:15000});
  let message='';late.stderr.on('data',d=>{message+=d;});
  const done=new Promise(resolve=>late.on('close',resolve));
  await new Promise(resolve=>setTimeout(resolve,700));
  assert.equal(late.exitCode,null,'the second system must wait');
  other.stdin.end('COMMIT;\n');
  assert.notEqual(await done,0);
  assert.match(message,/REWARD_X_PROMOTION_POST_ALREADY_USED/);
}finally{lines.close();if(!other.killed) other.stdin.end();}
console.log('Verified one X post cannot be used by both systems, also at the same moment');

// Returning users (decisions 58, 69, 70), on a second network whose boundary is not recorded yet.
run(readFileSync(new URL('docs/staged-sql/20261224_multilevel_returning_close_v1.sql',root),'utf8'));
run(`CREATE FUNCTION public.qa_returning(code text,start_block bigint,done integer,shift bigint,retry boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 -- done: 0 nothing finished, 1 every step finished. shift moves the vote.
 PERFORM public.qa_mission(code,start_block,retry);
 UPDATE public.eligibility_check_events SET network='testnet',entry_class='RETURNING' WHERE invite_code=code;
 UPDATE public.qa_events SET network='testnet',block_number=block_number+CASE event_type WHEN 'ALLOCATION_VOTE' THEN shift ELSE 0 END WHERE invite_code=code;
 UPDATE reward_admission_bridge.mission_retry_attempts_v1 a SET network='testnet' FROM public.invitations i WHERE i.id=a.invitation_id AND i.invite_code=code;
 UPDATE public.invitations SET activation_network='testnet',vote_completed=true,vote_completed_at=activated_at,
  vote_completed_block=start_block+5+shift,vote_round_id=130 WHERE invite_code=code;
 IF done=0 THEN UPDATE public.invitations SET apps_completed=1,vot3_converted=false WHERE invite_code=code; END IF;
END $$;
SELECT public.qa_returning('RIDLE',5000,1,0,false),public.qa_returning('RDONE',5100,1,0,false),
 public.qa_returning('RLATE',5200,1,5000,false),public.qa_returning('RREVIEW',5300,1,0,false),
 public.qa_returning('ROPEN',5400,0,0,false),public.qa_returning('RRETRY',5500,0,0,true),public.qa_returning('RVOTED',5600,0,0,false),
 public.qa_returning('RPAID',5700,0,0,false),public.qa_returning('RBOUND',5800,0,0,true);
SELECT public.qa_returning('NOPEN',5900,0,0,false); UPDATE public.eligibility_check_events SET entry_class='NEW' WHERE invite_code='NOPEN';
UPDATE public.invitations SET status='UNDER_REVIEW',sybil_status='REVIEW' WHERE invite_code='RREVIEW';
INSERT INTO reward_admission_bridge.holds VALUES('testnet','RPAID','HELD');
INSERT INTO reward_admission_bridge.mission_retry_settlement_bindings_v1 SELECT id,8999 FROM public.invitations WHERE invite_code='RBOUND';`);
const entry=(block,kind='RETURNING')=>`INSERT INTO public.eligibility_check_events VALUES(1,'ENTRY','0x','testnet','ELIGIBLE','${kind}',${block})`;
const proof=(start,vote,apps=3)=>JSON.stringify([{dappRoundId:129,startBlock:start,events:[
  ...Array.from({length:apps},(_,n)=>({event_type:'DAPP_REWARD',app_id:'a'+n,block_number:start+n})),
  {event_type:'VOT3_CONVERSION',app_id:null,block_number:start+4},
  ...(vote?[{event_type:'ALLOCATION_VOTE',app_id:null,block_number:vote}]:[])]}]);
const close=(code,start,windows=proof(start,null),finalized=9500)=>
  run(`SELECT public.close_returning_mission_v1('testnet','${code}',${finalized},'${windows}');`);

// Nothing changes until the boundary is recorded.
run(entry(9000)+';');
assert.equal(close('ROPEN',5400),'BEFORE_CUTOVER');
assert.equal(run("SELECT public.qa_complete('RIDLE');"),PAYABLE);
refuses("UPDATE public.invitations SET status='CANCELLED' WHERE invite_code='ROPEN'",'accepted invitation cannot be cancelled');
run("INSERT INTO reward_admission_bridge.five_level_cutover_v1 VALUES('testnet',131,9000);");
assert.equal(run("SELECT public.read_five_level_first_block_v1('testnet')||'|'||coalesce(public.read_five_level_first_block_v1('testnet-staging')::text,'none');"),'9000|none');

// Entry: returning users up to the last old block, new users always.
run(entry(8999)+';'+entry(9000,'NEW')+';');
refuses(entry(9000),'FIVE_LEVEL_RETURNING_ENTRY_CLOSED');
run("INSERT INTO public.eligibility_check_events VALUES(1,'ENTRY','0x','testnet','EXISTING_VEBETTER_USER','ACTIVE_EXISTING',9001);");

// Finished before the boundary: still paid under the old rules, however late it is collected.
assert.equal(close('RDONE',5100),'COMPLETED_BEFORE_CUTOVER');
assert.equal(run("SELECT public.qa_complete('RDONE');"),PAYABLE);
assert.equal(close('RDONE',5100),'NOT_OPEN');
assert.equal(close('RREVIEW',5300),'COMPLETED_BEFORE_CUTOVER');
assert.equal(close('RVOTED',5600,proof(5600,8999)),'COMPLETED_BEFORE_CUTOVER','a vote found only on the chain');
assert.equal(close('RBOUND',5800),'COMPLETED_BEFORE_CUTOVER');
// Finished after it: not paid, then ended.
assert.equal(run("SELECT public.qa_complete('RLATE');"),'ACTIVATING|PENDING|f|f');
assert.equal(close('RLATE',5200,proof(5200,10205)),'CLOSED');
// Refused without enough evidence, and never for a new user or reserved money.
assert.equal(close('ROPEN',5400,proof(5400,null),8999),'BEFORE_CUTOVER');
assert.equal(close('ROPEN',5400,'[]'),'PROOF_REQUIRED');
assert.equal(close('ROPEN',5401),'STALE_PROOF');
assert.equal(close('NOPEN',5900),'NOT_RETURNING');
assert.equal(close('RPAID',5700),'REWARD_LOCKED');
assert.equal(run("SELECT public.qa_state('NOPEN')||' '||public.qa_state('ROPEN');"),'ACTIVATING|PENDING|f|f ACTIVATING|PENDING|f|f');
// Unfinished missions end, with the slot returned once and no Sybil mark.
assert.equal(close('ROPEN',5400,proof(5400,9000)),'CLOSED','a vote in the first new block is too late');
assert.equal(close('RRETRY',5500),'CLOSED');
const ended=()=>run("SELECT string_agg(concat_ws('|',invite_code,status,reward_status,sybil_status,slot_released_at,inviter_released_at),' ' ORDER BY invite_code) FROM public.invitations WHERE invite_code IN ('RLATE','ROPEN','RRETRY');");
const before=ended();
assert.equal((before.match(/CANCELLED\|FORFEITED/g)??[]).length,3);
assert.doesNotMatch(before,/BLOCKED|REVIEW/);
for(const [code,start] of [['RLATE',5200],['ROPEN',5400],['RRETRY',5500]]) assert.equal(close(code,start),'ALREADY_CLOSED');
assert.equal(ended(),before,'a second run must not return the slot again');
assert.equal(run('SELECT count(*) FROM reward_admission_bridge.returning_mission_closures_v1;'),'3');
refuses("UPDATE public.invitations SET status='CANCELLED' WHERE invite_code='NOPEN'",'accepted invitation cannot be cancelled');
console.log('Verified returning missions end only when unfinished at the boundary');
run(`DROP DATABASE ${db} WITH (FORCE);`,'postgres');
