// Installs the generated live SQL beside the deployed legacy functions, then runs a cutover in which both
// systems share one on-chain balance. Local disposable server only.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, readdirSync} from 'node:fs';
import {buildLiveSql, buildLiveChange, toLive} from '../scripts/build-five-level-live-sql.mjs';
import {buildMultilevelSettlementManifest} from '../src/lib/rewards/multilevelSettlementManifest.ts';
import {createLegacyShell} from './support/legacy-mission-shell.mjs';

const db = 'five_level_live_qa', {run, real} = createLegacyShell(db);
const APP = '0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e';
const refuses = (sql, reason) => run(`DO $t$ BEGIN BEGIN ${sql}; RAISE EXCEPTION 'ACCEPTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'${reason}' THEN RAISE; END IF; END; END $t$;`);

// The rest of the tables both systems read, with the column types of the live database.
run(`CREATE TABLE public.sybil_v2_wallet_restrictions(wallet_address text NOT NULL,network text NOT NULL,status text NOT NULL);
CREATE TABLE public.sybil_v2_referral_invalidations(network text,invitation_id uuid,invitee_wallet text,status text);
ALTER TABLE public.sybil_v2_referral_assessments ADD COLUMN state text;
CREATE TABLE public.referral_activation_country_facts(source_invitation_id uuid,country_code text,country_source text);
CREATE TABLE public.referral_activation_language_facts(source_invitation_id uuid,language_code text,language_source text);
CREATE TABLE IF NOT EXISTS public.wallet_auth_sessions(wallet_address text,country_code text,country_source text,country_observed_at timestamptz);
CREATE TABLE IF NOT EXISTS public.referral_acquisition_country_facts(source_invitation_id uuid,country_code text,country_source text);
CREATE TABLE IF NOT EXISTS public.referral_country_recovery_facts(source_invitation_id uuid,country_code text,country_source text);
CREATE TABLE IF NOT EXISTS public.wallet_preferences(wallet_address text,language text);
CREATE TABLE public.reward_x_promotion_post_verifications(x_post_id text,verification_state text);
CREATE TABLE public.reward_x_promotion_receipts(x_post_id text);
CREATE TABLE public.reward_x_promotion_oauth_proofs(network text,recipient_wallet text,x_author_id text,verified_at timestamptz,proof_method text);
CREATE TABLE public.reward_x_promotion_x_identities(network text,recipient_wallet text,x_author_id text);
ALTER TABLE public.reward_x_promotion_post_submissions ADD COLUMN submission_state text;
ALTER TABLE public.reward_queue_entries ADD COLUMN reserved_amount_wei numeric(78,0),ADD COLUMN reservation_basis jsonb;
ALTER TABLE public.reward_payouts ADD COLUMN round_id bigint,ALTER COLUMN amount_wei TYPE numeric(78,0) USING amount_wei::numeric;
CREATE TABLE public.reward_rounds(id bigint,network text,app_id text);
ALTER TABLE public.reward_recovery_settlements ADD COLUMN network text,ADD COLUMN state text,ADD COLUMN settlement_kind text;
CREATE OR REPLACE FUNCTION public.get_lifetime_recognized_referral_ranking_v3_internal(p_network text,p_round bigint)
 RETURNS TABLE(wallet_address text,total_reward_wei numeric) LANGUAGE sql STABLE AS 'SELECT NULL::text,0::numeric WHERE false';
CREATE TABLE public.reward_x_promotion_obligations(network text,invite_code text);
CREATE TABLE public.reward_x_promotion_split_exemptions(queue_entry_id bigint,network text);
ALTER TABLE reward_admission_bridge.holds ADD COLUMN app_id text,ADD COLUMN amount_wei numeric(78,0);
ALTER TABLE reward_admission_bridge.mission_retry_attempts_v1 ADD COLUMN invite_code text,ADD COLUMN completed_at timestamptz,
 ADD COLUMN entered_at timestamptz,ADD COLUMN round_start_block bigint,ADD COLUMN round_end_block bigint,
 ADD COLUMN vote_window_start_block bigint,ADD COLUMN vote_window_end_block bigint,ADD COLUMN expired_at timestamptz,
 ADD COLUMN proof_finalized_through_block bigint;
CREATE TABLE reward_admission_bridge.vote_round_close_settings(id integer,enabled boolean,paused boolean);
CREATE TABLE reward_admission_bridge.vote_window_immediate_settings(id integer,enabled boolean,rolling_from_vote_round_id bigint);
CREATE TABLE reward_admission_bridge.elastic_settlement_settings(id integer,x_option_reserve_wei numeric,min_real_reward_wei numeric);
CREATE TABLE reward_admission_bridge.shared_pool_settings(id integer,enabled boolean);
CREATE TABLE public.reward_runtime_config(id integer,emergency_rewards_paused boolean,mainnet_funded_rewards_enabled boolean);
INSERT INTO reward_admission_bridge.vote_round_close_settings VALUES(1,true,false);
INSERT INTO reward_admission_bridge.vote_window_immediate_settings VALUES(1,true,126);
INSERT INTO reward_admission_bridge.elastic_settlement_settings VALUES(1,0,1);
INSERT INTO reward_admission_bridge.shared_pool_settings VALUES(1,true);
INSERT INTO public.reward_runtime_config VALUES(1,false,true);
CREATE OR REPLACE FUNCTION public.reward_x_promotion_policy_for_invitation_v3(text) RETURNS text LANGUAGE sql AS 'SELECT ''x-promotion-withheld-v3''::text';
CREATE FUNCTION public.read_effective_mission_reward_funding_v1(text,text)
 RETURNS TABLE(attempt_id bigint,reward_cohort_round_id bigint,reward_funding_allocation_receipt_id bigint)
 LANGUAGE sql STABLE AS 'SELECT NULL::bigint,reward_cohort_round_id,1::bigint FROM public.invitations WHERE invite_code=$1';
CREATE FUNCTION public.read_reward_vote_round_candidates_v1(text,bigint)
 RETURNS TABLE(invite_code text,completion_block bigint,reward_cohort_round_id bigint,reward_funding_allocation_receipt_id bigint)
 LANGUAGE sql STABLE AS 'SELECT invite_code,vote_completed_block,reward_cohort_round_id,1::bigint FROM public.invitations
  WHERE vote_round_id=$2 AND reward_status=''ELIGIBLE''';
CREATE FUNCTION public.read_reward_cohort_committed_wei(text,text,bigint,bigint) RETURNS numeric LANGUAGE sql AS 'SELECT 0::numeric';
CREATE FUNCTION public.read_reward_x_promotion_post_base_liability_wei(text,text) RETURNS numeric LANGUAGE sql AS 'SELECT 0::numeric';
CREATE FUNCTION public.read_reward_elastic_contingent_liability_wei_v1(text,text) RETURNS numeric LANGUAGE sql AS 'SELECT 0::numeric';
CREATE FUNCTION public.commit_reward_reservation(p_code text,p_net text,p_observed numeric,p_before numeric,p_amount numeric,
 p_algo text,p_quote bigint,p_block bigint,p_basis jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO public.reward_queue_entries(network,invite_code,status,reserved_amount_wei,reservation_basis)
 VALUES(p_net,p_code,'AWAITING_CLAIM',p_amount,p_basis);
 RETURN jsonb_build_object('reserved',true,'amountWei',p_amount::text,'status','AWAITING_CLAIM'); END $$;`);
// Exact rolling tables and functions of the deployed system.
const folder = new URL('../supabase/migrations/', import.meta.url);
const rolling = readFileSync(new URL('20261208013306_rolling_immediate_reward_authority_inactive_v2.sql', folder), 'utf8');
for (const table of ['vote_window_rolling_quotes_v2', 'vote_window_rolling_members_v2'])
  run(rolling.match(new RegExp(`CREATE TABLE reward_admission_bridge\\.${table} \\([\\s\\S]*?\\n\\);`))[0]);
run(['calculate_reward_policy_aware_quote_v1', 'reward_admission_bridge.read_rolling_window_protected_wei_v2',
  'reward_admission_bridge.read_rolling_window_authorized_quote_v2', 'read_outstanding_reward_liability',
  'commit_reward_vote_window_rolling_v2'].map(real).join('\n'));

const live = buildLiveSql();
const payoutChange=buildLiveChange(['20270105_multilevel_payout_recovery_preview_v2']);
assert.doesNotMatch(payoutChange,/veinvite_multilevel_staging/);
const settlementChange=buildLiveChange(['20270106_multilevel_settlement_recovery_preview_v2']);
assert.doesNotMatch(settlementChange,/veinvite_multilevel_staging/);
const connectionlessChange = buildLiveChange(['20270104_multilevel_connectionless_share_preview_v2']);
assert.match(connectionlessChange, /IF NOT veinvite_five_level\.enabled_v2\('mainnet'\) OR veinvite_five_level\.enabled_v2\('testnet'\)/);
assert.match(connectionlessChange, /CREATE FUNCTION public\.multilevel_preview_connectionless_state_v1/);
assert.match(connectionlessChange, /CREATE FUNCTION public\.multilevel_preview_connectionless_check_v1/);
assert.doesNotMatch(connectionlessChange, /veinvite_multilevel_staging/);
const liability = () => run(`SELECT public.read_outstanding_reward_liability('mainnet','${APP}');`);
const oldQuote = (code, balance) => {
  const r = JSON.parse(run(`SELECT public.commit_reward_vote_window_rolling_v2('${code}','mainnet',${balance},now(),99999);`));
  return r.reserved ? r.mode === 'ALREADY_RESERVED' ? r.mode : r.amountWei : r.reason;
};

// A failure in the last step must leave nothing behind.
assert.throws(() => run(live.replace(/COMMIT;\s*$/, "SELECT 1/0; COMMIT;")));
assert.equal(run("SELECT to_regnamespace('veinvite_five_level') IS NULL AND to_regclass('reward_admission_bridge.five_level_cutover_v1') IS NULL;"), 't');
// Supabase gives the API roles access to new public functions by default. The installer must take it back.
run('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;');
run(live);
assert.throws(() => run(live), 'a second install is refused');
assert.equal(run(`SELECT mode||'|'||(production_activated_at IS NULL) FROM veinvite_five_level.policy_control;`), 'OFF|true');
assert.equal(run("SELECT veinvite_five_level.enabled_v2('mainnet')::text||veinvite_five_level.enabled_v2('testnet');"), 'falsefalse');
assert.equal(run("SELECT has_table_privilege('service_role','veinvite_five_level.round_books','INSERT');"), 'f');
console.log('Verified the live ledger installs once, whole or not at all, and stays off');

// Every ledger call the application makes must exist under the same name and accept service_role.
const calls = new Set(), scan = dir => {
  for (const item of readdirSync(dir, {withFileTypes: true})) {
    const next = new URL(item.name + (item.isDirectory() ? '/' : ''), dir);
    if (item.isDirectory()) scan(next);
    else if (/\.tsx?$/.test(item.name)) for (const m of readFileSync(next, 'utf8').matchAll(/'(multilevel_preview_\w+_v\d)'/g)) calls.add(m[1]);
  }
};
scan(new URL('../src/', import.meta.url));
assert.ok(calls.size > 40);
const callable = new Set(run("SELECT proname FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'multilevel%' AND has_function_privilege('service_role',oid,'EXECUTE');").split('\n'));
assert.deepEqual([...calls].filter(name => !callable.has(name)), []);
console.log(`Verified all ${calls.size} ledger calls of the application exist in the live ledger`);

// The live database refuses a DELETE or UPDATE without a condition on the connection of the application.
const bodies = JSON.parse(run(`SELECT json_agg(json_build_object('name',p.proname,'body',p.prosrc)) FROM pg_proc p
 WHERE p.pronamespace='veinvite_five_level'::regnamespace OR (p.pronamespace='public'::regnamespace AND p.proname LIKE 'multilevel%');`));
const unguarded = bodies.filter(({body}) => body.replace(/--[^\n]*/g, '').split(';').some(part =>
  /\b(DELETE\s+FROM|UPDATE\s+[\w.]+(\s+(AS\s+)?\w+)?\s+SET)\b/i.test(part) && !/\bWHERE\b/i.test(part)));
assert.ok(bodies.length > 80);
assert.deepEqual(unguarded.map(f => f.name), []);
console.log('Verified no ledger function deletes or updates without a condition');

// While off, the existing system is unchanged.
run("SELECT public.qa_mission('ABCDEF2',100,false),public.qa_mission('ABCDEF3',200,false),public.qa_mission('ABCDEF4',300,false);");
for (const code of ['ABCDEF2', 'ABCDEF3']) run(`SELECT public.qa_complete('${code}');`);
assert.equal(liability(), '0');
assert.equal(run("BEGIN; SELECT public.commit_reward_vote_window_rolling_v2('ABCDEF2','mainnet',1000,now(),99999)->>'amountWei'; ROLLBACK;"), '333');
refuses("PERFORM public.multilevel_preview_tick_v2('mainnet')", 'DISABLED');
for (const at of ["now()+interval '1 minute'", "now()-interval '7 hours'"])
  refuses(`PERFORM veinvite_five_level.switch_on_v1(130,1000,${at})`, 'SWITCH_ON_OUTSIDE_FIRST_HOURS');
assert.equal(run('SELECT count(*) FROM reward_admission_bridge.five_level_cutover_v1;'), '0');

// Round 130 begins. 1000 is left from before, and 5000 arrives during the round.
const opened = run("SELECT now()-interval '1 hour';");
run(`SELECT veinvite_five_level.switch_on_v1(130,1000,'${opened}');`);
run(toLive(readFileSync(new URL('../docs/staged-sql/20270105_multilevel_payout_recovery_fixture_test.sql',import.meta.url),'utf8')).replace("net text:='testnet'","net text:='mainnet'"));
assert.throws(()=>execFileSync('psql',['-qAtX','-v','ON_ERROR_STOP=1','-d',db],{input:payoutChange,encoding:'utf8',stdio:'pipe'}),/PAYOUT_RECOVERY_ALREADY_INSTALLED/);
run(toLive(readFileSync(new URL('../docs/staged-sql/20270106_multilevel_settlement_recovery_fixture_test.sql',import.meta.url),'utf8')).replaceAll("net text:='testnet'","net text:='mainnet'"));
assert.throws(()=>execFileSync('psql',['-qAtX','-v','ON_ERROR_STOP=1','-d',db],{input:settlementChange,encoding:'utf8',stdio:'pipe'}),/SETTLEMENT_RECOVERY_ALREADY_INSTALLED/);
refuses(`PERFORM veinvite_five_level.switch_on_v1(130,1000,'${opened}')`, 'ALREADY_SWITCHED_ON');
assert.equal(run("SELECT concat_ws('|',c.first_round_id,c.first_block,l.first_round,l.first_block) FROM reward_admission_bridge.five_level_cutover_v1 c JOIN veinvite_five_level.launch_v2 l USING(network);"), '130|1000|130|1000');
assert.equal(oldQuote('ABCDEF2', 1000), 'FIVE_LEVEL_POOL_PENDING');
run(`SELECT public.multilevel_preview_window_v2('mainnet',130,'${opened}',now()+interval '1 day');`);
assert.equal(oldQuote('ABCDEF2', 6000), 'FIVE_LEVEL_POOL_PENDING', 'the arriving allocation must not be priced');

const fund = (round, amount, balance, tx, phase = 'VERIFIED') => {
  run(`UPDATE veinvite_five_level.pool_checks_v2 SET checked=NULL,lease=NULL,lease_until=NULL;`);
  const job = JSON.parse(run("SELECT public.multilevel_preview_take_pool_v2('mainnet');"));
  assert.equal(job.round, round);
  return JSON.parse(run(`SELECT public.multilevel_preview_finish_pool_v2('mainnet',${round},'${job.lease}','${phase}',${phase === 'READ_FAILED' ? 'NULL' : "clock_timestamp()-interval '1 second'"},'0x${tx.repeat(64)}:0','${amount}','${balance}');`)).phase;
};
const expected = () => run("SELECT v->>'expected' FROM public.multilevel_preview_pool_v2('mainnet') v;");
assert.equal(fund(130, 5000, 6000, 'a', 'CONFIRMING'), 'CONFIRMING');
assert.equal(expected(), '', 'the first round has no amount of its own to expect');
assert.equal(fund(130, 5000, 6000, 'a'), 'READY');
assert.equal(run("SELECT concat_ws('|',a.amount,f.fresh,w.pool) FROM veinvite_five_level.fresh_v2 a JOIN veinvite_five_level.funded_v2 f USING(network,round_id) JOIN veinvite_five_level.pool_windows_v2 w USING(network,round_id);"),
  '5000|0|0', 'the arrival is recorded, and none of it enters the new ledger');
const shown = () => run("SELECT concat_ws('|',v->>'round',v->>'pool',v->>'sharedBefore') FROM public.multilevel_preview_pool_v2('mainnet') v;");
assert.equal(shown(), '130|0|true');
assert.equal(liability(), '0');
// (1000 + 5000) / 3 members: the whole first pool, at the price of the existing system.
assert.equal(oldQuote('ABCDEF2', 6000), '2000');
assert.equal(liability(), '6000');
assert.equal(oldQuote('ABCDEF3', 6000), '2000');
assert.equal(oldQuote('ABCDEF2', 6000), 'ALREADY_RESERVED');
assert.equal(liability(), '6000');
// A share of a mission that ends without success is free again for a later retry of another old mission.
assert.equal(run(`BEGIN; UPDATE public.invitations SET ineligible_at=now(),sybil_status='BLOCKED' WHERE invite_code='ABCDEF4';
 SELECT public.read_outstanding_reward_liability('mainnet','${APP}'); ROLLBACK;`), '4000');
console.log('Verified the missions from before the change share the whole first pool');

// Round 131 begins with 2000 more. Round 130 is not settled yet, so nothing may be priced or published.
// The first round is long over by the clock of the test: move its window instead of waiting.
const next = run("SELECT clock_timestamp()-interval '1 minute';");
run(`SELECT public.multilevel_preview_window_v2('mainnet',131,'${next}',now()+interval '1 day');`);
assert.equal(oldQuote('ABCDEF4', 8000), 'AWAIT_CANONICAL_FINAL_EVIDENCE');
run("SELECT public.qa_complete('ABCDEF4');");
assert.equal(oldQuote('ABCDEF4', 8000), '2000', 'a share that is already protected is not delayed');
assert.equal(fund(131, 2000, 8000, 'b', 'CONFIRMING'), 'CONFIRMING');
assert.equal(expected(), '2000', 'the amount is known as soon as the transfer is seen');
run("SELECT veinvite_five_level.refresh_facts_v2();");
assert.equal(run("SELECT v->>'poolState'||'|'||(v#>>'{levels,0,estimate}') FROM public.multilevel_preview_stats_v2('mainnet','0x'||repeat('a',40),true) v;"),
  'CHECKING|0', 'the personal estimate uses the same expected amount');
assert.equal(fund(131, 2000, 8000, 'b', 'READ_FAILED'), 'READ_FAILED');
assert.equal(expected(), '2000', 'one failed read does not hide it');
// Older money joins only with an approval, and leaves out what is owed and what must stay: 9500-6000-2000-1000.
run("INSERT INTO veinvite_five_level.saved_funds_v2(network,round_id,keep,at_most) VALUES('mainnet',131,1000,400);");
assert.equal(fund(131, 2000, 9500, 'b'), 'SETTLING');
assert.equal(expected(), '2400', 'never more than the approved maximum');
run("UPDATE veinvite_five_level.saved_funds_v2 SET at_most=5000 WHERE round_id=131;");
assert.equal(fund(131, 2000, 9500, 'b'), 'SETTLING');
assert.equal(expected(), '2500');
assert.equal(fund(131, 2000, 8900, 'b'), 'SETTLING');
assert.equal(expected(), '2000', 'nothing is added when only the part to keep is left');
assert.equal(fund(131, 2000, 9500, 'b'), 'SETTLING');
assert.equal(run("SELECT count(*) FROM veinvite_five_level.fresh_v2 WHERE round_id=131;"), '0', 'an expected amount is not money yet');
const round = JSON.parse(run("SELECT public.multilevel_preview_round_input_v1('mainnet',130);"));
assert.equal(round.participantPoolWei, '0');
// Activity in the first round counts for the rankings but creates no reward, not even an empty one.
const wallet = c => '0x' + c.repeat(40);
const active = {eventId: 'a1', actorWallet: wallet('a'), proofId: 'p1', uplines: [{wallet: wallet('b'), active: true}]};
const counted = buildMultilevelSettlementManifest({...round, activeEvents: [active], onboardingEvents: [{...active, eventId: 'o1', proofId: 'p2', actorWallet: wallet('c'), leaderOnly: true}]});
assert.deepEqual([counted.entitlements.length, counted.generalReturnNextWei, counted.qualifiedEvents.length], [0, '0', 2]);
const manifest = buildMultilevelSettlementManifest(round);
assert.equal(manifest.generalReturnNextWei, '0');
run(`SELECT public.multilevel_preview_rehearse_settlement_v1('mainnet',130,'${JSON.stringify(manifest)}'::jsonb);`);
// One unit short of what both systems owe: 6000 and the 2000 that arrived.
assert.equal(fund(131, 2000, 7999, 'b'), 'REVIEW');
assert.equal(expected(), '', 'a mismatch hides the expected amount');
assert.equal(run("SELECT used IS NULL FROM veinvite_five_level.saved_funds_v2;"), 't');
assert.equal(run('SELECT count(*) FROM veinvite_five_level.funded_v2;'), '1', 'a refused pool leaves nothing behind');
assert.equal(fund(131, 2000, 9500, 'b'), 'READY');
assert.equal(expected(), '');
assert.equal(run('SELECT used FROM veinvite_five_level.saved_funds_v2;'), '500');
assert.equal(run("SELECT concat_ws('|',w.pool,b.budget_onboarding_wei,b.budget_active_wei,b.budget_leader_wei) FROM veinvite_five_level.pool_windows_v2 w JOIN veinvite_five_level.round_books b USING(network,round_id) WHERE round_id=131;"), '2500|1500|750|250');
assert.equal(shown(), '131|2500|false');
assert.equal(run("SELECT veinvite_five_level.own_money_v1('mainnet');"), '2500');
assert.equal(liability(), '8500', '9500 less the 1000 that stays');
console.log('Verified the second pool belongs to the new ledger alone, and nothing is counted twice');

// The emergency stop of the live app reaches the new ledger before anything is signed into it.
run('UPDATE public.reward_runtime_config SET emergency_rewards_paused=true;');
const send = `PERFORM public.multilevel_preview_commit_send_v2('mainnet','${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}',gen_random_uuid(),'x','x','x','x',1)`;
refuses(send, 'EMERGENCY_REWARD_PAUSE');
run('UPDATE public.reward_runtime_config SET emergency_rewards_paused=false;');
assert.equal(run(`SELECT public.multilevel_preview_commit_send_v2('mainnet','${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}',gen_random_uuid(),'x','x','x','x',1);`), 'STALE');

// An emergency stop closes the new ledger without releasing its money to the existing system.
assert.equal(run('SELECT veinvite_five_level.pause_v1(true);'), 'OFF');
refuses("PERFORM public.multilevel_preview_tick_v2('mainnet')", 'DISABLED');
assert.equal(liability(), '8500');
assert.equal(run("SELECT veinvite_five_level.old_quotes_wait_v1('mainnet');"), 't');
assert.equal(run('SELECT veinvite_five_level.pause_v1(false);'), 'LIVE');
assert.equal(run("SELECT veinvite_five_level.old_quotes_wait_v1('mainnet');"), 'f');
console.log('Verified the emergency stop keeps both sides of the balance protected');
run(`DROP DATABASE ${db} WITH (FORCE);`, 'postgres');

