import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

import { changedQuickly, closeFamily, fundedTogether, gatheringSinks, routineRecheckMs, supportFindings, watchEnd }
  from '../src/lib/sybil/v2/familyMoneyRules.ts';
import { groupCases, plainReasons } from '../src/lib/sybil/v2/reviewCases.ts';
import { evaluateSybilV2Policy } from '../src/lib/sybil/v2/policy.ts';

const w = n => '0x' + String(n).padStart(40, '0');
const e18 = n => (BigInt(n) * 10n ** 18n).toString();
const from = (sender, asset, n) => ({ sender, asset, totalAmountWei: e18(n) });
const state = signals => evaluateSybilV2Policy({ requiredChecksComplete: true, analysisFailed: false,
  activeRestriction: false, signals }).state;
const asSignals = found => found.map(x => ({ code: x.code, family: 'FUNDING', strength: x.strength, score: x.score }));

test('help from the direct inviter never pauses a reward by itself', () => {
  const line = [w(1), w(2)];
  assert.deepEqual(supportFindings(line, [from(w(2), 'VTHO', 500)], new Map()), []);
  const b3tr = supportFindings(line, [from(w(2), 'B3TR', 50)], new Map());
  assert.equal(b3tr[0].code, 'INVITER_B3TR_SUPPORT');
  assert.notEqual(state(asSignals(b3tr)), 'HOLD');
});

test('help from a related member is reviewed, an unrelated one is only a clue', () => {
  const line = [w(1), w(2), w(3)];
  const related = supportFindings(line, [from(w(4), 'VTHO', 10)], new Map([[w(4), [w(4), w(3)]]]));
  assert.equal(related[0].code, 'FAMILY_MISSION_SUPPORT');
  assert.equal(state(asSignals(related)), 'HOLD');
  const other = supportFindings(line, [from(w(5), 'B3TR', 10)], new Map([[w(5), [w(5), w(9)]]]));
  assert.equal(other[0].code, 'MEMBER_MISSION_SUPPORT');
  assert.notEqual(state(asSignals(other)), 'HOLD');
  assert.deepEqual(supportFindings(line, [from(w(6), 'B3TR', 10)], new Map()), []);
  assert.deepEqual(supportFindings(line, [{ sender: w(4), asset: 'VTHO', totalAmountWei: '1' }],
    new Map([[w(4), [w(4), w(3)]]])), []);
});

test('a family is limited to five steps', () => {
  const long = Array.from({ length: 8 }, (_, i) => w(i + 1));
  assert.equal(closeFamily(long, [w(6)]), true);
  assert.equal(closeFamily(long, [w(7)]), false);
});

test('gathering needs two different wallets inside the window', () => {
  const row = (wallet, second, sink = w(90)) => ({ wallet, sink, second });
  assert.deepEqual(gatheringSinks(w(1), [row(w(1), 0), row(w(2), 1800)], 2), [w(90)]);
  assert.deepEqual(gatheringSinks(w(1), [row(w(1), 0), row(w(2), 1801)], 2), []);
  assert.deepEqual(gatheringSinks(w(1), [row(w(1), 0), row(w(1), 5)], 2), []);
  assert.deepEqual(gatheringSinks(w(4), [row(w(1), 0), row(w(2), 1)], 2), []);
});

test('friends paid close together count only when enough of them also vote together', () => {
  // Example limits. The real ones are kept in the database.
  const limits = { friends: 3, paidBlocks: 7000, voteBlocks: 400 };
  const row = (code, block, vote) => ({ code, vote, blocks: [block, block] });
  assert.deepEqual(fundedTogether('A', [row('A', 0, 9000), row('B', 50, 9100), row('C', 7000, 9400)], limits), ['B', 'C']);
  assert.deepEqual(fundedTogether('A', [row('A', 0, 9000), row('B', 50, 9100), row('C', 7001, 9400)], limits), []);
  assert.deepEqual(fundedTogether('A', [row('A', 0, 9000), row('B', 50, 9100), row('C', 100, 9401)], limits), []);
  assert.deepEqual(fundedTogether('A', [row('A', 0, 9000), row('B', 50, 9100)], limits), []);
  assert.deepEqual(fundedTogether('D', [row('A', 0, 9000), row('B', 1, 9000), row('C', 2, 9000), row('D', 3, 20000)], limits), []);
});

test('a wallet change is quick when two known visits are ten minutes apart at most', () => {
  const seen = (first, last) => ({ first_seen_at: `2026-12-01T00:${first}:00Z`, last_seen_at: `2026-12-01T00:${last}:00Z` });
  assert.equal(changedQuickly(seen('00', '05'), seen('15', '40')), true);
  assert.equal(changedQuickly(seen('00', '05'), seen('16', '40')), false);
});

test('routine rechecks slow down and end', () => {
  const day = 86_400_000;
  const now = Date.parse('2027-02-10T00:00:00Z');
  const ago = days => new Date(now - days * day).toISOString();
  assert.equal(routineRecheckMs(null, now, null), day);
  assert.equal(routineRecheckMs(ago(3), now, 'CLEAR'), day / 4);
  assert.equal(routineRecheckMs(ago(20), now, 'CLEAR'), day);
  assert.equal(routineRecheckMs(ago(32), now, 'CLEAR'), null);
  assert.equal(routineRecheckMs(ago(32), now, 'HOLD'), day / 4);
  assert.equal(watchEnd(null, 900), 900);
  assert.equal(watchEnd(100, 1_000_000), 259_300);
});

test('three confirmed friends pause new invitations until the operator resumes them', async () => {
  const source = await readFile(new URL('../src/lib/sybil/v2/inviterPause.ts', import.meta.url), 'utf8');
  const rows = { invitations: [{ invite_code: 'C' }, { invite_code: 'E' }],
    sybil_v2_referral_invalidations: [{ invite_code: 'C' }], saved: [] };
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022 } }).outputText, { module, exports: module.exports,
    require: name => name === 'server-only' ? {} : { supabaseAdmin: { from: table => {
      const query = { select: () => query, eq: () => query, limit: async () => ({ data: rows[table], error: null }),
        insert: async row => (rows.saved.push(row), { error: null }) };
      return query;
    } } } });
  const { pausedInviters, inviterPauseKey, resumeInviter } = module.exports;
  const row = (code, day) => ({ inviter_wallet: w(1), invite_code: code, recorded_at: `2026-12-0${day}T00:00:00Z` });
  const three = [row('A', 1), row('B', 2), row('C', 3)];
  assert.equal(pausedInviters(three.slice(1), new Map()).length, 0);
  assert.equal(pausedInviters([row('A', 1), row('A', 2), row('B', 3)], new Map()).length, 0);
  const [paused] = pausedInviters(three, new Map());
  assert.equal(paused.count, 3);
  assert.equal(paused.latestCode, 'C');
  const resumed = new Map([[w(1), '2026-12-04T00:00:00Z']]);
  assert.equal(pausedInviters(three, resumed).length, 0);
  assert.equal(pausedInviters([...three, row('D', 5)], resumed).length, 1);
  // The database refuses a decision on the invalidated referral C.
  assert.equal(await resumeInviter(paused, 'mainnet', w(8), 'checked by hand'), true);
  assert.equal(rows.saved[0].invite_code, 'E');
  assert.equal(rows.saved[0].evidence_key, inviterPauseKey(w(1), 'C'));
  rows.invitations.pop();
  assert.equal(await resumeInviter(paused, 'mainnet', w(8), 'checked by hand'), false);
});

test('family findings never reach an automatic restriction', async () => {
  const pipeline = await readFile(new URL('../src/lib/sybil/v2/pipeline.ts', import.meta.url), 'utf8');
  assert.match(pipeline, /const automaticHold = evaluateSybilV2Policy\(\{ \.\.\.policyInput, signals \}\)/u);
  const after = pipeline.slice(pipeline.indexOf('const automaticHold ='), pipeline.indexOf('export async function runSybilV2PolicyReassessmentBatch'));
  assert.doesNotMatch(after, /policy\.state === 'HOLD' &&/u);
  // Database rules may accept any stored HIGH or FUNDING fact, so none is stored that way.
  const money = await readFile(new URL('../src/lib/sybil/v2/familyMoney.ts', import.meta.url), 'utf8');
  assert.match(money, /const STORED = \{ evidence_family: 'POST_PAYOUT', strength: 'MEDIUM'/u);
  assert.doesNotMatch(money.slice(money.indexOf('const STORED')), /'HIGH'|'FUNDING'/u);
  assert.equal((after.match(/automaticHold &&/gu) ?? []).length >= 9, true);
});

test('related holds become one case with a plain reason and advice', () => {
  const held = (code, line, more = {}) => ({ code, friend: line[0], codes: ['FAMILY_B3TR_RETURN'], domains: 1,
    heldAt: '2026-12-0' + code.length, line, confirmedNearby: 0, canClear: true, ...more });
  const cases = groupCases([held('A', [w(1), w(10)]), held('BB', [w(2), w(20)]), held('CCC', [w(3), w(10), w(20)])]);
  assert.equal(cases.length, 1);
  assert.deepEqual(cases[0].codes, ['A', 'BB', 'CCC']);
  assert.equal(cases[0].advice, 'CHECK');
  const apart = groupCases([held('A', [w(1), w(10)]), held('BB', [w(2), w(20)], { confirmedNearby: 2 })]);
  assert.deepEqual(apart.map(x => x.advice), ['CHECK', 'BLOCK']);
  assert.match(plainReasons(['UNKNOWN'])[0], /확인/u);
  const quick = groupCases([held('A', [w(1), w(10)]), held('BB', [w(2), w(20)], { codes: ['SHARED_BROWSER', 'SHARED_BROWSER_QUICK'] })]);
  assert.deepEqual(quick.map(x => x.id), ['BB', 'A']);
  assert.equal(quick[0].advice, 'CHECK');
  assert.equal(quick[0].reasons.length, 1);
});
