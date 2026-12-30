import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

import { evaluateSybilV2Policy } from '../src/lib/sybil/v2/policy.ts';
import * as rules from '../src/lib/sybil/v2/familyMoneyRules.ts';

const w = n => '0x' + String(n).padStart(40, '0');
const nodeRequire = createRequire(import.meta.url);
const lib = new URL('../src/lib/sybil/v2/', import.meta.url);
const B3TR = '0x5ef79995fe8a89e0812330e4378eb2660cede699';
const VOT3 = '0x76ca782b59c74d088c7d2cce2f211bc00836c602';
const POOL = '0x6bee7ddab6c99d5b2af0554eaea484ce18f52631';
const REWARD = '0x4811710b0c25cc7e05baf214b3a939cf893f1cbff4d0b219e680f069a4f204a2';
const VTHO = '0x0000000000000000000000000000456e65726779';

// Examples only. The real limits are kept in the database.
const LIMITS = { friends: 3, paidBlocks: 8000, voteBlocks: 400, joinBlocks: 300, gatherWallets: 2, gatherSeconds: 1500, sideSeconds: 200,
  sideSpanSeconds: 2000, sideApps: 2, sideDays: 2, sideWindowDays: 10, missionSeconds: 1000, missionApps: 2,
  returnWei: Object.fromEntries(['B3TR', 'VOT3', 'VET', 'VTHO'].map((coin, i) => [coin, (i === 3 ? 7n : 2n) * 10n ** 18n + ''])) };

/** A small stand-in for the few query steps this module uses. */
function database(tables) {
  let clock = Date.parse('2026-12-28T00:00:00Z');
  const query = name => {
    const checks = [];
    let order, limit = Infinity, count = 0;
    const api = {
      select: () => api,
      eq: (k, v) => (checks.push(r => r[k] === v), api),
      in: (k, v) => (checks.push(r => v.includes(r[k])), api),
      gt: (k, v) => (checks.push(r => r[k] > v), api),
      lt: (k, v) => (checks.push(r => r[k] < v), api),
      range: (from, to) => (limit = to + 1, api),
      gte: (k, v) => (checks.push(r => r[k] >= v), api),
      lte: (k, v) => (checks.push(r => r[k] <= v), api),
      order: (k, o) => (order = [k, o.ascending ? 1 : -1], api),
      limit: n => (limit = n, api),
      upsert: rows => {
        for (const row of [rows].flat()) {
          if (tables[name].some(r => r.dedupe_key === row.dedupe_key)) continue;
          tables[name].push({ ...row, created_at: new Date(clock += 1000).toISOString() });
          count += 1;
        }
        return Promise.resolve({ error: null, count });
      },
      then: (done, fail) => {
        let data = (tables[name] ?? []).filter(r => checks.every(c => c(r)));
        if (order) data = data.sort((a, b) => (a[order[0]] > b[order[0]] ? 1 : -1) * order[1]);
        return Promise.resolve({ data: data.slice(0, limit), error: null }).then(done, fail);
      },
    };
    return api;
  };
  return { from: query };
}

async function load(tables, transfers, fetchAccount, tip = 1000) {
  const compile = async name => ts.transpileModule(await readFile(new URL(name, lib), 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const topic = wallet => '0x' + wallet.slice(2).padStart(64, '0');
  const run = (code, mocks) => {
    const module = { exports: {} };
    vm.runInNewContext(code, { module, exports: module.exports, console, URL, AbortSignal, fetch: fetchAccount, BigInt,
      require: name => name in mocks ? mocks[name] : nodeRequire(name) });
    return module.exports;
  };
  const network = { getVeBetterNetworkConfig: () => ({ b3trAddress: B3TR, vot3Address: VOT3, x2EarnRewardsPoolAddress: POOL, nodeUrl: 'https://node.invalid' }) };
  const base = { 'server-only': {}, '@/lib/supabaseServer': { supabaseAdmin: database(tables) },
    '@/lib/vebetter/network': network, '@/lib/sybil/v2/version': { SYBIL_V2_ANALYZER_VERSION: 'test' } };
  const returns = run(await compile('returnWindow.ts'), base);
  const thor = { filterRawEventLogs: async ({ range, options, criteriaSet }) => (assert.ok(criteriaSet.length <= 10), transfers)
    .filter(t => t.block >= range.from && t.block <= range.to && criteriaSet.some(c =>
      c.address === (t.token ?? B3TR) && c.topic0 === (t.app ? REWARD : returns.TRANSFER_EVENT) && (!c.topic1 || c.topic1 === topic(t.from)) && (!c.topic2 || c.topic2 === topic(t.to))))
    .slice(options.offset, options.offset + options.limit)
    .map((t, i) => ({ address: t.token ?? B3TR, topics: [t.app ? REWARD : returns.TRANSFER_EVENT, t.app ?? topic(t.from), topic(t.to)],
      data: '0x' + (BigInt(t.amount) * 10n ** 18n).toString(16).padStart(64, '0'),
      meta: { blockNumber: t.block, blockTimestamp: 1_800_000_000 + t.block * 10, txID: '0x' + String(t.block * 10 + i).padStart(64, 'a'),
        txOrigin: t.from, clauseIndex: 0, logIndex: 0 } })),
    filterTransferLogs: async ({ range, criteriaSet: [c] }) => transfers
      .filter(t => t.token === 'VET' && t.block >= range.from && t.block <= range.to && t.from === c.sender && t.to === c.recipient)
      .map(t => ({ sender: t.from, recipient: t.to, amount: '0x' + (BigInt(t.amount) * 10n ** 18n).toString(16),
        meta: { blockNumber: t.block, blockTimestamp: 1_800_000_000 + t.block * 10, txID: '0x' + String(t.block).padStart(64, 'b') } })) };
  const analytics = { loadAnalyticsExcludedWallets: async wallets => new Set(wallets.filter(x => (tables.testers ?? []).includes(x))) };
  const automatic = run(await compile('automaticRules.ts'), { ...base, './familyMoneyRules.ts': rules });
  const coordination = run(await compile('coordination.ts'), { ...base, '@/lib/sybil/v2/analyticsExcludedWallets': analytics,
    '@/lib/sybil/v2/familyMoneyRules': rules, '@/lib/sybil/v2/returnWindow': returns });
  return run(await compile('familyMoney.ts'), { ...base, '@/lib/sybil/v2/analyticsExcludedWallets': analytics, '@/lib/sybil/v2/coordination': coordination, '@/lib/sybil/v2/automaticRules': automatic, '@vechain/sdk-network': { ThorClient: { at: () => ({ logs: thor, blocks: { getBlockCompressed: async () => ({ number: tip }) } }) } },
    '@/lib/sybil/v2/familyMoneyRules': rules, '@/lib/sybil/v2/returnWindow': returns });
}

const invite = (friend, inviter, code) => ({ invite_code: code, activation_network: 'mainnet', inviter_wallet: w(inviter),
  invitee_wallet: w(friend), activation_block: 100, vote_completed: true, vote_completed_block: 200 });
const world = () => ({ invitations: [invite(1, 2, 'AAA1111'), invite(2, 3, 'BBB1111'), invite(4, 3, 'CCC1111')],
  sybil_v2_evidence_records: [], sybil_v2_assessment_events: [],
  sybil_auto_rule: [{ enabled: true, started_at: '2026-11-30T00:00:00Z', limits: LIMITS }] });
const plain = async () => ({ ok: true, json: async () => ({ hasCode: false }) });
const judged = tables => tables.sybil_v2_evidence_records.filter(r => r.signal_code === 'AUTO_RULE_HIT')
  .map(r => r.invite_code + ' ' + r.evidence.rule).sort();
const codes = result => Array.from(result.signals, s => s.code).sort();

test('B3TR sent two steps up the referral line asks for a review, once', async () => {
  const tables = world();
  const money = await load(tables, [{ from: w(1), to: w(3), amount: 5, block: 300 }], plain);
  const first = await money.loadFamilySignals(tables.invitations[0], 1000, new Set());
  assert.deepEqual(codes(first), ['FAMILY_B3TR_RETURN']);
  assert.equal(first.signals[0].strength, 'HIGH');
  const stored = tables.sybil_v2_evidence_records.length;
  assert.equal(tables.sybil_v2_evidence_records.every(r => r.evidence_family === 'POST_PAYOUT' && r.strength !== 'HIGH'), true);
  await money.loadFamilySignals(tables.invitations[0], 1000, new Set());
  assert.equal(tables.sybil_v2_evidence_records.length, stored);
});

test('an approval covers what was known, a later transfer counts again', async () => {
  const tables = world();
  const transfers = [{ from: w(1), to: w(2), amount: 5, block: 300 }];
  const money = await load(tables, transfers, plain);
  await money.loadFamilySignals(tables.invitations[0], 1000, new Set());
  tables.sybil_v2_assessment_events.push({ invite_code: 'AAA1111', source: 'OPERATOR', state: 'CLEAR',
    created_at: '2026-12-28T00:00:05.000Z' });
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[0], 1000, new Set())), []);
  for (let i = 0; i < 6; i += 1) transfers.push({ from: w(1), to: w(2), amount: 1, block: 400 + i });
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[0], 1000, new Set())), ['FAMILY_B3TR_RETURN']);
});

test('mission money is judged by who sent it', async () => {
  const tables = world();
  tables.sybil_v2_evidence_records.push({ invite_code: 'AAA1111', signal_code: 'V218_FUNDING_COMPLETE', observed_block: 200,
    evidence: { sources: [{ sender: w(4), asset: 'VTHO', totalAmountWei: '9000000000000000000' },
      { sender: w(2), asset: 'VTHO', totalAmountWei: '9000000000000000000' },
      { sender: w(3), asset: 'VTHO', totalAmountWei: '9000000000000000000' },
      { sender: w(77), asset: 'B3TR', totalAmountWei: '9000000000000000000' }] } });
  const money = await load(tables, [], plain);
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[0], 1000, new Set())), ['FAMILY_MISSION_SUPPORT']);
});

test('ordinary use, contracts and transfers after the watch are ignored', async () => {
  const tables = world();
  const transfers = [{ from: w(1), to: w(50), amount: 9, block: 300 }, { from: w(1), to: w(2), amount: 9, block: 900_000 }];
  const contract = await load(tables, transfers, async () => ({ ok: true, json: async () => ({ hasCode: true }) }));
  assert.deepEqual(codes(await contract.loadFamilySignals(tables.invitations[0], 1_000_000, new Set())), []);
  assert.equal(tables.sybil_v2_evidence_records.length, 0);
  const waiting = await contract.loadFamilySignals(tables.invitations[0], null, new Set());
  assert.equal(waiting.ready, false);
});

test('two friends sending to one plain wallet together ask for a review', async () => {
  const tables = world();
  const transfers = [1, 4].map((n, i) => ({ from: w(n), to: w(60), amount: 5, block: 300 + i }));
  const money = await load(tables, transfers, plain);
  await money.loadFamilySignals(tables.invitations[2], 1000, new Set());
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[0], 1000, new Set())), ['SHARED_B3TR_GATHERING']);
  assert.deepEqual(judged(tables), ['AAA1111 SHARED_B3TR_GATHERING']);
});

test('an approved wallet is read once a day until the watch ends', async () => {
  const tables = world();
  const money = await load(tables, [], plain);
  const now = Date.parse('2026-12-28T00:00:00Z');
  const voted = days => ({ ...tables.invitations[0], vote_completed_at: new Date(now - days * 86_400_000).toISOString() });
  assert.equal(await money.approvedWatchDue(voted(3), now), true);
  await money.recordApprovedWatch(voted(3), now);
  assert.equal(await money.approvedWatchDue(voted(3), now), false);
  assert.equal(await money.approvedWatchDue(voted(3), now + 2 * 86_400_000), true);
  assert.equal(await money.approvedWatchDue(voted(40), now), false);
  assert.equal(await money.approvedWatchDue({ ...voted(3), vote_completed_at: null }, now), false);
});

const hold = result => evaluateSybilV2Policy({ requiredChecksComplete: true, analysisFailed: false,
  activeRestriction: false, signals: Array.from(result.signals) }).state === 'HOLD';
const approve = (tables, code, at) => tables.sybil_v2_assessment_events.push({ invite_code: code, source: 'OPERATOR',
  state: 'CLEAR', created_at: at });

test('a wallet used by a crowd is no gathering place', async () => {
  const tables = world();
  const transfers = [1, 4].map((n, i) => ({ from: w(n), to: w(60), amount: 5, block: 300 + i }));
  for (let n = 1000; n < 1100; n += 1) transfers.push({ from: w(n), to: w(60), amount: 1, block: 350 });
  const money = await load(tables, transfers, plain);
  await money.loadFamilySignals(tables.invitations[2], 1000, new Set());
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[0], 1000, new Set())), []);
});

test('an inviter giving B3TR to a third friend asks for a review, approved friends are not counted', async () => {
  const tables = world();
  tables.invitations.push(invite(5, 3, 'DDD1111'));
  tables.invitations[1].vote_completed_block = 700; // Not together with the others.
  const transfers = [2, 4].map((n, i) => ({ from: w(3), to: w(n), amount: 1, block: 150 + i * 700 }));
  const money = await load(tables, transfers, plain);
  const read = () => money.loadFamilySignals(tables.invitations[1], 1000, new Set());
  assert.deepEqual(codes(await read()), []);
  transfers.push({ from: w(3), to: w(5), amount: 1, block: 160 });
  approve(tables, 'DDD1111', '2026-12-28T00:00:00.000Z');
  assert.deepEqual(codes(await read()), []);
  tables.sybil_v2_assessment_events.length = 0;
  const found = await read();
  assert.deepEqual(codes(found), ['INVITER_B3TR_REPEATED']);
  assert.deepEqual(judged(tables), ['BBB1111 INVITER_B3TR_REPEATED']);
  assert.equal(hold(found), true);
  approve(tables, 'BBB1111', '2027-01-01T00:00:00.000Z');
  assert.deepEqual(codes(await read()), []);
});

test('a long friend list is asked in small questions', async () => {
  const tables = world();
  for (let n = 100; n < 125; n += 1) tables.invitations.push(invite(n, 3, 'N' + n));
  tables.invitations[1].vote_completed_block = 700;
  const money = await load(tables, [2, 4, 124].map(n => ({ from: w(3), to: w(n), amount: 1, block: 150 })), plain);
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[1], 1000, new Set())), ['INVITER_B3TR_REPEATED']);
});

test('one member paying three friends in a row who vote together asks for a review', async () => {
  const tables = world();
  tables.invitations.push({ ...invite(5, 8, 'DDD1111'), vote_completed_block: 400 }, invite(9, 20, 'EEE1111'));
  const transfers = [[1, 90], [2, 120]].map(([n, block]) => ({ from: w(9), to: w(n), amount: 9, block, token: VTHO }));
  const money = await load(tables, transfers, plain);
  const read = () => money.loadFamilySignals(tables.invitations[0], 1000, new Set());
  assert.deepEqual(codes(await read()), []);
  transfers.push({ from: w(9), to: w(5), amount: 4, block: 130, token: VTHO });
  assert.deepEqual(codes(await read()), []);
  transfers.push({ from: w(9), to: w(5), amount: 5, block: 130, token: VTHO });
  approve(tables, 'DDD1111', '2026-12-28T00:00:00.000Z');
  assert.deepEqual(codes(await read()), []);
  tables.sybil_v2_assessment_events.length = 0;
  const found = await read();
  assert.deepEqual(codes(found), ['FRIENDS_PAID_IN_A_ROW']);
  assert.deepEqual(judged(tables), ['AAA1111 FRIENDS_PAID_IN_A_ROW']);
  assert.equal(hold(found), true);
});

test('two participants on one browser ask for a review, bystanders and test wallets do not', async () => {
  const tables = world();
  const visit = (n, client, minute) => ({ client_id: client, wallet_address: w(n),
    first_seen_at: `2026-12-01T00:${minute}:00Z`, last_seen_at: `2026-12-01T00:${minute}:30Z` });
  tables.security_client_wallet_observations = [visit(1, 'x', '00'), visit(77, 'x', '01'), visit(4, 'y', '05')];
  const money = await load(tables, [], plain);
  const read = () => money.loadFamilySignals(tables.invitations[0], 1000, new Set());
  assert.deepEqual(codes(await read()), []);
  tables.security_client_wallet_observations.push(visit(4, 'x', '30'));
  tables.testers = [w(4)];
  assert.deepEqual(codes(await read()), []);
  tables.testers = [];
  const slow = await read();
  assert.deepEqual(codes(slow), ['SHARED_BROWSER']);
  assert.equal(hold(slow), true);
  tables.security_client_wallet_observations.push(visit(4, 'z', '02'), visit(1, 'z', '03'));
  assert.deepEqual(codes(await read()), ['SHARED_BROWSER', 'SHARED_BROWSER_QUICK']);
});

test('coins sent to the inviter are added up and written down one by one', async () => {
  const tables = world();
  const transfers = [{ from: w(1), to: w(2), amount: 6, block: 120, token: VTHO }, { from: w(1), to: w(2), amount: 1, block: 130, token: B3TR },
    { from: w(1), to: w(50), amount: 9, block: 140, token: 'VET' }];
  const money = await load(tables, transfers, plain);
  const read = () => money.loadFamilySignals(tables.invitations[0], 1000, new Set());
  const written = () => tables.sybil_v2_evidence_records.filter(r => r.signal_code === 'FRIEND_TO_INVITER');
  assert.deepEqual(codes(await read()), ['FAMILY_B3TR_RETURN']);
  assert.deepEqual(written().map(r => r.evidence.asset).sort(), ['B3TR', 'VTHO']);
  assert.equal(written().every(r => r.strength === 'INFO' && r.score === 0), true);
  transfers.push({ from: w(1), to: w(2), amount: 1, block: 500, token: VTHO }, { from: w(1), to: w(2), amount: 1, block: 510, token: 'VET' });
  const found = await read();
  assert.deepEqual(codes(found), ['FAMILY_B3TR_RETURN', 'INVITEE_COIN_RETURN']);
  assert.deepEqual(written().map(r => r.evidence.asset).sort(), ['B3TR', 'VET', 'VTHO', 'VTHO']);
  assert.equal(tables.sybil_v2_evidence_records.every(r => r.evidence_family === 'POST_PAYOUT' && r.strength !== 'HIGH'), true);
});

test('coins from a stranger only ask for a review unless they came with the joining', async () => {
  const tables = world();
  tables.invitations.push(...[1, 2, 5].map((n, i) => ({ ...invite(n + 100, 8, 'DDD111' + i), vote_completed_block: 5000 })), invite(9, 20, 'EEE1111'));
  const target = tables.invitations.find(row => row.invite_code === 'DDD1110');
  const paidBy = async (n, block) => {
    tables.sybil_v2_evidence_records.length = 0;
    const money = await load(tables, [101, 102, 105].map(to => ({ from: w(n), to: w(to), amount: 9, block, token: VTHO })), plain);
    assert.deepEqual(codes(await money.loadFamilySignals(target, 6000, new Set())), ['FRIENDS_PAID_IN_A_ROW']);
    return judged(tables);
  };
  assert.deepEqual(await paidBy(9, 4000), []);
  assert.deepEqual(await paidBy(9, 400), ['DDD1110 FRIENDS_PAID_IN_A_ROW']);
  assert.deepEqual(await paidBy(8, 4000), ['DDD1110 FRIENDS_PAID_IN_A_ROW']);
});

test('after the vote the inviter may send gas but no other coin', async () => {
  const tables = world();
  const transfers = [{ from: w(2), to: w(1), amount: 50, block: 300, token: VTHO }, { from: w(2), to: w(1), amount: 5, block: 150 }];
  const money = await load(tables, transfers, plain);
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[0], 1000, new Set())), []);
  transfers.push({ from: w(2), to: w(1), amount: 5, block: 300, token: 'VET' });
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[0], 1000, new Set())), ['INVITER_PAID_AFTER_VOTE']);
  assert.deepEqual(judged(tables), ['AAA1111 INVITER_PAID_AFTER_VOTE']);
});

test('older friends are still read once a day, and nothing before the start', async () => {
  const tables = world();
  for (const row of tables.invitations) row.reward_status = 'PAID';
  const block = 400_000;
  const transfers = [{ from: w(1), to: w(2), amount: 3, block }, { from: w(1), to: w(3), amount: 4, block },
    { from: w(3), to: w(4), amount: 5, block, token: VOT3 }];
  const money = await load(tables, transfers, plain, 410_000);
  const start = Date.parse('2027-01-01T00:00:00Z');
  let checked = 0;
  for (let turn = 0; turn < 144; turn += 1) checked += await money.watchOlderFriends(start + turn * 600_000);
  assert.equal(checked, 3);
  const found = tables.sybil_v2_evidence_records.map(r => [r.invite_code, r.signal_code, r.evidence.level ?? ''].join(' ')).sort();
  assert.deepEqual(found, ['AAA1111 FAMILY_B3TR_RETURN 2', 'AAA1111 FRIEND_TO_INVITER ', 'CCC1111 AUTO_RULE_HIT ', 'CCC1111 INVITER_PAID_AFTER_VOTE ']);
  tables.sybil_auto_rule = [];
  assert.equal(await money.watchOlderFriends(start), 0);
});

test('nothing from before the announcement counts, and without it only the older checks run', async () => {
  const transfers = [{ from: w(1), to: w(2), amount: 9, block: 120, token: VTHO },
    ...[1, 4].map((n, i) => ({ from: w(n), to: w(60), amount: 5, block: 300 + i })),
    ...[2, 4, 5].map(n => ({ from: w(3), to: w(n), amount: 1, block: 150 }))];
  for (const rule of [[], [{ enabled: true, started_at: '2030-01-01T00:00:00Z', limits: LIMITS }]]) {
    const tables = { ...world(), sybil_auto_rule: rule };
    tables.invitations.push(invite(5, 3, 'DDD1111'));
    tables.security_client_wallet_observations = [1, 4].map(n => ({ client_id: 'x', wallet_address: w(n),
      first_seen_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-01T00:00:00Z' }));
    const money = await load(tables, transfers, plain);
    for (const row of tables.invitations) await money.loadFamilySignals(row, 1000, new Set());
    for (const row of tables.invitations) assert.deepEqual(codes(await money.loadFamilySignals(row, 1000, new Set())), []);
    assert.deepEqual(judged(tables), []);
  }
});

const use = (friend, app, block) => ({ to: w(friend), app: '0x' + String(app).repeat(64), block, token: POOL, amount: 1, from: POOL });

test('two wallets going through different apps side by side on several days are judged, batch payments are not', async () => {
  const tables = world();
  const day = 8640;
  const run = async uses => {
    tables.sybil_v2_evidence_records.length = 0;
    const money = await load(tables, uses, plain, 200_000);
    return codes(await money.loadFamilySignals(tables.invitations[0], 200_000, new Set()));
  };
  const pair = (block, gap) => [use(1, 7, block), use(2, 7, block + gap), use(1, 8, block + 60), use(2, 8, block + 60 + gap)];
  assert.deepEqual(await run([...pair(150_000, 10), ...pair(150_000 + 3 * day, 10)]), ['MOVED_TOGETHER']);
  assert.deepEqual(judged(tables), ['AAA1111 MOVED_TOGETHER']);
  assert.deepEqual(await run(pair(150_000, 10)), []);
  assert.deepEqual(await run([...pair(150_000, 0), ...pair(150_000 + 3 * day, 0)]), []);
  assert.deepEqual(await run([...pair(150_000, 50), ...pair(150_000 + 3 * day, 50)]), []);
  const oneApp = block => [use(1, 7, block), use(2, 7, block + 5)];
  assert.deepEqual(await run([0, 1, 2, 3, 4].flatMap(n => oneApp(150_000 + n * day))), []);
});

test('two friends of one inviter doing their missions together only ask for a review', async () => {
  const tables = world();
  const uses = [use(2, 7, 120), use(4, 7, 140), use(2, 8, 130), use(4, 8, 150)];
  const money = await load(tables, uses, plain);
  const read = () => money.loadFamilySignals(tables.invitations[1], 1000, new Set());
  const found = await read();
  assert.deepEqual(codes(found), ['MISSIONS_TOGETHER']);
  assert.equal(hold(found), true);
  assert.deepEqual(judged(tables), []);
  tables.sybil_v2_evidence_records.length = 0;
  approve(tables, 'CCC1111', '2026-12-28T00:00:00.000Z');
  assert.deepEqual(codes(await read()), []);
});

test('missing limits stop the rules instead of guessing', () => {
  assert.equal(rules.readLimits(LIMITS).returnWei.VTHO, 7n * 10n ** 18n);
  assert.throws(() => rules.readLimits({ ...LIMITS, sideDays: undefined }), /incomplete/u);
  assert.throws(() => rules.readLimits(null), /incomplete/u);
});
