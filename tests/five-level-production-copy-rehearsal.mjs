// The cutover rehearsal on a structure-only copy of the live database: every real table, constraint, trigger and
// function, and synthetic missions only. Not part of CI, because the copy is made by hand (see the audit document).
//   PRODUCTION_COPY_DB=<local database> PGHOST=127.0.0.1 PGPASSWORD=disposable node <this file>
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {buildLiveSql} from '../scripts/build-five-level-live-sql.mjs';
import {buildMultilevelSettlementManifest} from '../src/lib/rewards/multilevelSettlementManifest.ts';

assert.ok(['localhost', '127.0.0.1'].includes(process.env.PGHOST ?? ''), 'local disposable server only');
assert.equal(process.env.PGPASSWORD, 'disposable');
const source = process.env.PRODUCTION_COPY_DB ?? '';
assert.match(source, /^\w+$/);
const psql = (db, input) => execFileSync('psql', ['-qAtX', '-v', 'ON_ERROR_STOP=1', '-d', db],
  {input: `SET client_min_messages=warning;\n${input}`, encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 26}).trim();

const APP = '0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e';
const E18 = 10n ** 18n, OLD = ['ABCDEF2', 'ABCDEF3', 'ABCDEF4'], NEW = 'ABCDEF5';
const json = value => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

// The switches as they are in the live app on 2026-12-25.
const settings = `
INSERT INTO public.reward_runtime_config SELECT (jsonb_populate_record(NULL::public.reward_runtime_config,to_jsonb(d)||${json({
  id: 1, note: 'rehearsal', updated_at: '2026-11-04', emergency_rewards_paused: false, mainnet_funded_rewards_enabled: true,
  reward_recovery_enabled: true, sybil_v2_enforcement_enabled: true, reward_x_promotion_enabled: true,
  reward_x_promotion_payout_enabled: true, reward_x_promotion_shadow_enabled: true, reward_x_promotion_live_started_at: '2026-10-11',
  reward_x_promotion_shadow_started_at: '2026-10-08', reward_x_promotion_policy_version: 'x-promotion-withheld-10pct-v3',
  reward_x_promotion_v3_cutover_at: '2026-11-23', reward_x_promotion_early_canonical_enabled: true,
  reward_x_promotion_external_verification_ready: true, reward_x_promotion_external_verification_started_at: '2026-10-26',
  reward_boost_reserve_enabled: true, reward_boost_reserve_shadow_enabled: true, reward_boost_reserve_adaptive_v2_enabled: true,
  reward_boost_early_empty_rollover_enabled: true, reward_boost_current_topup_target_round_id: 123,
  reward_boost_reserve_promotion_reserve_bps: 1500, reward_boost_reserve_long_incomplete_rounds: 2,
  sybil_v2_enforcement_reason: 'Synthetic rehearsal settings', sybil_v2_enforcement_changed_at: '2026-09-23',
  sybil_v2_automatic_observation_started_at: '2026-09-23', emergency_pause_reason: 'Synthetic rehearsal settings', emergency_pause_network: 'mainnet',
  emergency_pause_changed_at: '2026-09-28', emergency_pause_changed_by: '0x' + '1'.repeat(40)})})).* FROM (SELECT 1) d;
INSERT INTO reward_admission_bridge.mission_auto_reset_settings_v1(id,enabled,minimum_finality_blocks,first_automatic_round_id,two_round_policy_enabled) VALUES(1,true,12,126,true);
INSERT INTO reward_admission_bridge.shared_pool_settings(id,enabled,enabled_at,policy_version) VALUES(1,true,now(),'shared-pool-v1');
INSERT INTO reward_admission_bridge.mission_retry_settings_v1(id,enabled,first_retry_round_id) VALUES(1,false,126);
INSERT INTO reward_admission_bridge.vote_round_close_settings(id,enabled,paused,enabled_at,grace_hours,first_vote_round_id) VALUES(1,true,false,now(),24,125);
INSERT INTO reward_admission_bridge.vote_window_immediate_settings(id,enabled,last_vote_round_id,first_vote_round_id,rolling_from_vote_round_id) VALUES(1,true,125,125,126);
INSERT INTO reward_admission_bridge.elastic_settlement_settings(id,enabled,policy_version,close_grace_hours,rollout_not_before,min_real_reward_wei,x_option_reserve_wei,allow_protected_partial_settlement)
 VALUES(1,true,'elastic-closed-cohort-v1',24,'2026-11-05',1,10000000000000000000,true);
-- The heartbeat of the X service is the only answer that is not real.
CREATE OR REPLACE FUNCTION public.read_reward_x_promotion_external_runtime_readiness_v1(p_network text,p_max_age_seconds integer DEFAULT 1200) RETURNS jsonb
 LANGUAGE sql STABLE AS 'SELECT ''{"ready":true}''::jsonb';`;

const hex = (seed, n) => `'0x'||substr(md5('${seed}a')||md5('${seed}b'),1,${n})`;
// One mission with every proof stored, waiting for its final decision. Only this setup step skips the triggers.
const mission = (code, start, round, id) => {
  const w = hex(code, 40), at = `date_trunc('second',now())-interval '3 hours'`;
  const event = (kind, n, app, amount, vote) => `('${code}-${n}','${code}','mainnet',${w},'${kind}',${hex(code + n, 64)},${start + n},${at},${app},${amount},${vote},1,0)`;
  return `SET session_replication_role=replica;
INSERT INTO public.vebetter_round_allocations(id,network,app_id,vebetter_round_id,x_allocation_pool_address,claim_tx_id,claim_block_number,claim_block_timestamp,
 recipient_wallet,caller_wallet,total_amount_wei,unallocated_amount_wei,team_allocation_amount_wei,rewards_allocation_amount_wei)
 OVERRIDING SYSTEM VALUE VALUES(${round - 2},'mainnet','${APP}',${round - 2},'0x${'2'.repeat(40)}',${hex('alloc' + round, 64)},50,now(),'0x${'3'.repeat(40)}','0x${'3'.repeat(40)}',0,0,0,0) ON CONFLICT DO NOTHING;
INSERT INTO public.referral_links(inviter_wallet,referral_key,status) VALUES(${hex('inviter' + code, 40)},md5('${code}link'),'ACTIVE');
INSERT INTO public.eligibility_check_events(id,invite_code,wallet_address,network,checked_block,outcome,entry_class)
 OVERRIDING SYSTEM VALUE VALUES(${id},'${code}',${w},'mainnet',${start},'ELIGIBLE','NEW');
INSERT INTO public.invite_impact_events(event_key,invite_code,network,wallet_address,event_type,tx_id,block_number,block_timestamp,app_id,amount_wei,vote_round_id,tx_index,clause_index)
 VALUES ${[1, 2, 3].map(n => event('DAPP_REWARD', n, hex('app' + n, 64), "'1'", 'NULL')).join()},
 ${event('VOT3_CONVERSION', 4, 'NULL', "'5'", 'NULL')},${event('ALLOCATION_VOTE', 5, 'NULL', 'NULL', round)};
INSERT INTO public.invitations(id,invite_code,inviter_wallet,invitee_wallet,invite_slot,status,reward_status,sybil_status,activated_at,activation_block,activation_network,
  eligibility_check_id,apps_completed,rewards_received,apps_completed_at,apps_completed_block,vot3_converted,vot3_converted_at,vot3_converted_block,
  vot3_conversion_tx_id,vot3_conversion_amount_wei,vote_completed,vote_completed_at,vote_completed_block,vote_round_id,impact_sync_complete_at,impact_last_synced_block,
  reward_cohort_round_id,reward_funding_allocation_receipt_id,reward_cohort_binding_source,identity_link_status,identity_link_checked_at,identity_link_policy_version,identity_link_evidence)
 SELECT md5('${code}')::uuid,'${code}',${hex('inviter' + code, 40)},${w},1,'ACTIVATING','PENDING','NOT_CHECKED',${at},${start},'mainnet',${id},3,3,${at},${start + 3},true,${at},${start + 4},
  ${hex(code + 4, 64)},'5',true,${at},${start + 5},${round},now(),${start + 50},${round - 1},${round - 2},'ROUND_MATCH','NO_KNOWN_LINK',now(),'security_client_v2','{"observedClientCount":"1"}';
INSERT INTO public.security_clients(id,client_hash) VALUES(md5('client${code}')::uuid,md5('${code}1')||md5('${code}2'));
INSERT INTO public.security_client_wallet_observations(client_id,wallet_address) VALUES(md5('client${code}')::uuid,${w});
INSERT INTO public.sybil_v2_referral_assessments(invite_code,network,state,policy_version,analyzer_version,revision,risk_score,evidence_cutoff_block,assessed_at)
 VALUES('${code}','mainnet','CLEAR','v2','v2',1,0,${start + 50},now());
INSERT INTO public.sybil_v2_reward_clearances(invite_code,network,verdict,policy_version,analyzer_version,assessment_revision,evidence_cutoff_block,risk_score,evidence_digest)
 VALUES('${code}','mainnet','CLEAR','v2','v2',1,${start + 50},0,md5('${code}'));
INSERT INTO reward_admission_bridge.mission_two_round_resolution_v1(invitation_id,network,dapp_round_id,attempt_start_block,dapp_end_block,vote_start_block,vote_end_block,finalized_through_block,complete,events)
 SELECT md5('${code}')::uuid,'mainnet',${round - 1},${start},${start + 4},${start + 5},${start + 40},${start + 52},true,jsonb_agg(to_jsonb(e)-'id'-'created_at') FROM public.invite_impact_events e WHERE invite_code='${code}';
SET session_replication_role=origin;`;
};
// The same write the application makes when a mission is approved. Every real trigger runs.
const complete = code => `UPDATE public.invitations SET status='COMPLETED',sybil_status='CLEAR',sybil_checked_at=now(),sybil_source='ONCHAIN',sybil_reason='rehearsal' WHERE invite_code='${code}'
 RETURNING concat_ws('|',status,reward_status,reward_eligible_at IS NOT NULL);`;

const open = name => {
  psql('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE);\nCREATE DATABASE ${name} TEMPLATE ${source};`);
  const run = sql => psql(name, sql);
  assert.equal(run('SELECT count(*) FROM public.invitations;'), '0', 'the copy must hold no member');
  run(settings + OLD.map((code, i) => mission(code, 100 * (i + 1), 130, i + 1)).join('\n'));
  return {run,
    done: code => run(complete(code)),
    liability: () => BigInt(run(`SELECT public.read_outstanding_reward_liability('mainnet','${APP}');`)),
    quote: (code, balance) => {
      const r = JSON.parse(run(`SELECT public.commit_reward_vote_window_rolling_v2('${code}','mainnet',${balance},now(),99999);`));
      return r.reserved ? r.mode === 'ALREADY_RESERVED' ? r.mode : r.amountWei : r.reason;
    },
    refuses: (sql, reason) => run(`DO $t$ BEGIN BEGIN ${sql}; RAISE EXCEPTION 'ACCEPTED';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'${reason}' THEN RAISE; END IF; END; END $t$;`),
    drop: () => psql('postgres', `DROP DATABASE ${name} WITH (FORCE);`)};
};

const live = buildLiveSql();
// Row counts of every table outside the new ledger, and the money the existing system wrote.
const footprint = db => db.run(`SELECT string_agg(t||'='||(xpath('/row/n/text()',query_to_xml('SELECT count(*) n FROM '||t,false,true,'')))[1]::text,',' ORDER BY t)
 FROM (SELECT c.oid::regclass::text t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r'
  AND n.nspname IN('public','reward_admission_bridge','notification_history_private')
  AND c.relname NOT IN('five_level_cutover_v1','returning_mission_closures_v1')) x;
 SELECT string_agg(concat_ws('|',q.invite_code,q.status,q.reserved_amount_wei,s.base_amount_wei,s.promotion_amount_wei),',' ORDER BY q.invite_code)
  FROM public.reward_queue_entries q LEFT JOIN public.reward_x_promotion_splits s ON s.queue_entry_id=q.id;
 SELECT string_agg(concat_ws('|',invite_code,status,reward_status,slot_released_at IS NULL),',' ORDER BY invite_code) FROM public.invitations;`);
const everyday = db => {
  const said = OLD.map(code => db.done(code));
  for (const code of OLD) said.push(db.quote(code, 900n * E18));
  return [...said, db.liability(), footprint(db)].join('\n');
};

// 1. Installed but switched off, the live app must do exactly what it does today.
const today = open('five_level_copy_today');
const expected = everyday(today);
today.drop();
assert.match(expected, new RegExp(`ABCDEF2\\|AWAITING_CLAIM\\|${300n * E18}\\|`));
const off = open('five_level_copy_off');
assert.throws(() => off.run(live.replace(/COMMIT;\s*$/, 'SELECT 1/0; COMMIT;')));
assert.equal(off.run("SELECT to_regnamespace('veinvite_five_level') IS NULL;"), 't', 'a failed install leaves nothing behind');
off.run(live);
assert.equal(everyday(off), expected);
off.drop();
console.log('Verified the live app behaves the same with the update installed and switched off');

// 2. The cutover. Three old missions run while round 130 begins; one mission starts after it.
const db = open('five_level_copy_cutover'), {run, done, quote, liability, refuses} = db;
run(live);
assert.equal(done('ABCDEF2'), 'COMPLETED|ELIGIBLE|t');
assert.equal(done('ABCDEF3'), 'COMPLETED|ELIGIBLE|t');
const opened = run("SELECT now()-interval '1 hour';");
run(`SELECT veinvite_five_level.switch_on_v1(130,1000,'${opened}');`);
assert.equal(quote('ABCDEF2', 1000n * E18), 'FIVE_LEVEL_POOL_PENDING');
run(`SELECT public.multilevel_preview_window_v2('mainnet',130,'${opened}',now()+interval '1 day');`);
const fund = (round, amount, balance, tx) => {
  run('UPDATE veinvite_five_level.pool_checks_v2 SET checked=NULL,lease=NULL,lease_until=NULL;');
  const job = JSON.parse(run("SELECT public.multilevel_preview_take_pool_v2('mainnet');"));
  assert.equal(job.round, round);
  return JSON.parse(run(`SELECT public.multilevel_preview_finish_pool_v2('mainnet',${round},'${job.lease}','VERIFIED',clock_timestamp()-interval '1 second','0x${tx.repeat(64)}:0','${amount}','${balance}');`)).phase;
};
assert.equal(fund(130, 5000n * E18, 6000n * E18, 'a'), 'READY');
assert.equal(liability(), 0n);
assert.equal(quote('ABCDEF2', 6000n * E18), String(2000n * E18), 'the whole first pool, shared the old way');
assert.equal(quote('ABCDEF3', 6000n * E18), String(2000n * E18));
assert.equal(liability(), 6000n * E18, 'the unfinished third mission keeps its share');
console.log('Verified the missions from before the change share the whole first pool');

// 3. A mission that starts after the change finishes under the same real gates, but is paid by the new ledger only.
run(mission(NEW, 1100, 131, 5));
assert.equal(done(NEW), 'COMPLETED|PENDING|f', 'finished, and not payable by the existing system');
assert.equal(run(`SELECT count(*) FROM reward_admission_bridge.read_live_vote_window_members_v2('mainnet',131) WHERE invite_code='${NEW}';`), '0');
refuses(`INSERT INTO public.reward_queue_entries(invite_code,recipient_wallet,network,status,eligible_at,eligibility_check_id,entry_class)
 SELECT invite_code,inviter_wallet,'mainnet','AWAITING_CLAIM',now(),5,'NEW' FROM public.invitations WHERE invite_code='${NEW}'`, 'FIVE_LEVEL_MISSION_NOT_PAYABLE_HERE');
// An unfinished mission of a returning friend is closed and frees the invite place. A finished one is kept.
const RETURNING = 'ABCDEF6', KEPT = 'ABCDEF7';
for (const [code, start, id] of [[RETURNING, 600, 6], [KEPT, 700, 7]]) run(mission(code, start, 130, id)
  + `SET session_replication_role=replica; UPDATE public.eligibility_check_events SET entry_class='RETURNING' WHERE id=${id};`
  + (code === RETURNING ? `UPDATE public.invitations SET vote_completed=false,vote_completed_at=NULL,vote_completed_block=NULL,vote_round_id=NULL WHERE invite_code='${code}';` : ''));
const close = (code, start) => run(`SELECT public.close_returning_mission_v1('mainnet','${code}',1200,'[{"dappRoundId":129,"startBlock":${start},"events":[]}]');`);
assert.equal(close(KEPT, 700), 'COMPLETED_BEFORE_CUTOVER');
assert.equal(close(RETURNING, 600), 'CLOSED');
assert.equal(run(`SELECT concat_ws('|',status,reward_status,slot_released_at IS NOT NULL) FROM public.invitations WHERE invite_code='${RETURNING}';`), 'CANCELLED|FORFEITED|t');
// This rehearsal goes on with the three missions the first pool was shared between.
run(`SET session_replication_role=replica; DELETE FROM public.invitations WHERE invite_code='${KEPT}';`);
console.log('Verified new and returning missions under the real triggers');

// 4. Round 131 brings 2000. It belongs to the new ledger alone.
const next = run("SELECT clock_timestamp()-interval '1 minute';");
run(`SELECT public.multilevel_preview_window_v2('mainnet',131,'${next}',now()+interval '1 day');`);
assert.equal(done('ABCDEF4'), 'COMPLETED|ELIGIBLE|t');
assert.equal(quote('ABCDEF4', 8000n * E18), String(2000n * E18), 'a protected share is not delayed');
assert.equal(fund(131, 2000n * E18, 8000n * E18, 'b'), 'SETTLING');
const round = JSON.parse(run("SELECT public.multilevel_preview_round_input_v1('mainnet',130);"));
const manifest = buildMultilevelSettlementManifest(round);
run(`SELECT public.multilevel_preview_rehearse_settlement_v1('mainnet',130,${json(manifest)});`);
assert.equal(fund(131, 2000n * E18, 8000n * E18 - 1n, 'b'), 'REVIEW', 'one unit short of what both systems owe');
assert.equal(fund(131, 2000n * E18, 8000n * E18, 'b'), 'READY');
assert.equal(liability(), 8000n * E18);
assert.equal(run("SELECT veinvite_five_level.own_money_v1('mainnet');"), String(2000n * E18));
assert.equal(run('SELECT sum(reserved_amount_wei) FROM public.reward_queue_entries;'), String(6000n * E18));
console.log('Verified the second pool belongs to the new ledger alone, and nothing is counted twice');

// 5. When round 131 ends, the settlement finds the new mission and nothing from the old system.
run(`SET session_replication_role=replica; UPDATE veinvite_five_level.pool_windows_v2 SET closes=now()-interval '1 second' WHERE round_id=131;`);
const ticket = JSON.parse(run("SELECT public.multilevel_preview_settle_take_v2('mainnet',131,1000,2000);"));
assert.equal(ticket.phase, 'REVIEW');
assert.equal(run("SELECT string_agg(i.invite_code,',') FROM veinvite_five_level.settle_items_v2 q JOIN public.invitations i ON lower(i.invitee_wallet)=q.wallet WHERE q.kind='ONBOARDING' AND q.round_id=131;"), NEW);
const graph = JSON.parse(run("SELECT public.multilevel_preview_settle_graph_v2('mainnet',131);"));
assert.deepEqual(graph.edges.map(e => e.edgeId), [...OLD, NEW]);
console.log('Verified the settlement of the second round picks up exactly the new mission');

// 6. Every reading call of the new screens answers on the real tables.
const wallet = run(`SELECT invitee_wallet FROM public.invitations WHERE invite_code='${NEW}';`);
run("SELECT public.multilevel_preview_facts_v2('mainnet');");
for (const call of ["tick_v2('mainnet')", "health_v2('mainnet')", "due_x_v2('mainnet')", "live_due_v2('mainnet')", "payment_watch_v2('mainnet')",
  "pool_v2('mainnet')", "settle_status_v2('mainnet')", "windows_due_v2('mainnet')",
  `history_v2('mainnet','${wallet}',999)`, `list_wallet_v2('mainnet','${wallet}')`, `notice_v2('mainnet','${wallet}')`,
  `stats_v2('mainnet','${wallet}',true)`, "ranks_v2('mainnet',false,true,'total',1)", "ranks_v2('mainnet',true,true,'total',1)"])
  run(`SET ROLE service_role; SELECT public.multilevel_preview_${call};`);

// 7. The emergency stops protect both sides.
assert.equal(run('SELECT veinvite_five_level.pause_v1(true);'), 'OFF');
refuses("PERFORM public.multilevel_preview_tick_v2('mainnet')", 'DISABLED');
assert.equal(liability(), 8000n * E18);
assert.equal(run('SELECT veinvite_five_level.pause_v1(false);'), 'LIVE');
console.log('Verified the reading calls and the emergency stop');
db.drop();
