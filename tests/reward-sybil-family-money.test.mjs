import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

import * as rules from '../src/lib/sybil/v2/familyMoneyRules.ts';

const w = n => '0x' + String(n).padStart(40, '0');
const nodeRequire = createRequire(import.meta.url);
const lib = new URL('../src/lib/sybil/v2/', import.meta.url);
const B3TR = '0x5ef79995fe8a89e0812330e4378eb2660cede699';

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
        let data = tables[name].filter(r => checks.every(c => c(r)));
        if (order) data = data.sort((a, b) => (a[order[0]] > b[order[0]] ? 1 : -1) * order[1]);
        return Promise.resolve({ data: data.slice(0, limit), error: null }).then(done, fail);
      },
    };
    return api;
  };
  return { from: query };
}

async function load(tables, transfers, fetchAccount) {
  const compile = async name => ts.transpileModule(await readFile(new URL(name, lib), 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const topic = wallet => '0x' + wallet.slice(2).padStart(64, '0');
  const run = (code, mocks) => {
    const module = { exports: {} };
    vm.runInNewContext(code, { module, exports: module.exports, console, URL, AbortSignal, fetch: fetchAccount, BigInt,
      require: name => name in mocks ? mocks[name] : nodeRequire(name) });
    return module.exports;
  };
  const network = { getVeBetterNetworkConfig: () => ({ b3trAddress: B3TR, nodeUrl: 'https://node.invalid' }) };
  const base = { 'server-only': {}, '@/lib/supabaseServer': { supabaseAdmin: database(tables) },
    '@/lib/vebetter/network': network, '@/lib/sybil/v2/version': { SYBIL_V2_ANALYZER_VERSION: 'test' } };
  const returns = run(await compile('returnWindow.ts'), base);
  const thor = { filterRawEventLogs: async ({ range, options, criteriaSet }) => transfers
    .filter(t => t.block >= range.from && t.block <= range.to && criteriaSet.some(c =>
      c.topic1 === topic(t.from) && (!c.topic2 || c.topic2 === topic(t.to))))
    .slice(options.offset, options.offset + options.limit)
    .map((t, i) => ({ address: B3TR, topics: [returns.TRANSFER_EVENT, topic(t.from), topic(t.to)],
      data: '0x' + (BigInt(t.amount) * 10n ** 18n).toString(16).padStart(64, '0'),
      meta: { blockNumber: t.block, blockTimestamp: 1_800_000_000 + t.block * 10, txID: '0x' + String(t.block * 10 + i).padStart(64, 'a'),
        txOrigin: t.from, clauseIndex: 0, logIndex: 0 } })) };
  return run(await compile('familyMoney.ts'), { ...base, '@vechain/sdk-network': { ThorClient: { at: () => ({ logs: thor }) } },
    '@/lib/sybil/v2/familyMoneyRules': rules, '@/lib/sybil/v2/returnWindow': returns });
}

const invite = (friend, inviter, code) => ({ invite_code: code, activation_network: 'mainnet', inviter_wallet: w(inviter),
  invitee_wallet: w(friend), activation_block: 100, vote_completed: true, vote_completed_block: 200 });
const world = () => ({ invitations: [invite(1, 2, 'AAA1111'), invite(2, 3, 'BBB1111'), invite(4, 3, 'CCC1111')],
  sybil_v2_evidence_records: [], sybil_v2_assessment_events: [] });
const plain = async () => ({ ok: true, json: async () => ({ hasCode: false }) });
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

test('three friends sending to one plain wallet together ask for a review', async () => {
  const tables = world();
  const transfers = [1, 2, 4].map((n, i) => ({ from: w(n), to: w(60), amount: 5, block: 300 + i }));
  const money = await load(tables, transfers, plain);
  await money.loadFamilySignals(tables.invitations[1], 1000, new Set());
  await money.loadFamilySignals(tables.invitations[2], 1000, new Set());
  assert.deepEqual(codes(await money.loadFamilySignals(tables.invitations[0], 1000, new Set())), ['SHARED_B3TR_GATHERING']);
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
