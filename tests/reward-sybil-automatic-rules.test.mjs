import test from 'node:test';
import assert from 'node:assert/strict';

import { applyAutomaticRules, loadAutomaticRules } from '../src/lib/sybil/v2/automaticRules.ts';
import { restrictionCause } from '../src/lib/sybil/v2/restrictionCause.ts';

const database = (read, answers = {}) => {
  const called = [];
  const query = { select: () => query, order: () => query, limit: async () => read };
  return { called, from: () => query, rpc: async (name, args) => name === 'sync_sybil_reward_debts' ? (answers.sync ?? { error: null })
    : (called.push([name, args.p_code]), answers[args.p_code]) };
};

// Examples only. The real limits are kept in the database.
const LIMITS = { ...Object.fromEntries(['friends', 'paidBlocks', 'voteBlocks', 'joinBlocks', 'gatherWallets', 'gatherSeconds', 'sideSeconds',
  'sideSpanSeconds', 'sideApps', 'sideDays', 'sideWindowDays', 'missionSeconds', 'missionApps'].map(key => [key, 9])),
returnWei: { B3TR: '9', VOT3: '9', VET: '9', VTHO: '9' } };

test('nothing happens before the database rule is installed', async () => {
  const db = database({ data: null, error: { code: 'PGRST205', message: 'missing' } });
  assert.deepEqual(await applyAutomaticRules(db), {});
  assert.equal(db.called.length, 0);
});

test('one failure does not stop the others, and is reported', async () => {
  const rows = { data: [{ invite_code: 'AAA2222' }, { invite_code: 'BBB2222' }], error: null };
  const good = database(rows, { AAA2222: { data: 'RESTRICTED', error: null }, BBB2222: { data: 'RESTRICTED', error: null } });
  const told = [];
  const tell = async codes => { told.push(...codes); };
  assert.deepEqual(await applyAutomaticRules(good, tell, async () => {}), { RESTRICTED: 2 });
  assert.deepEqual(told, ['SYBIL_AUTOMATIC']);
  const bad = database(rows, { AAA2222: { data: null, error: { message: 'x' } }, BBB2222: { data: 'INVALIDATED', error: null } });
  await assert.rejects(applyAutomaticRules(bad, tell, async () => {}), /failed for 1/u);
  assert.equal(bad.called.length, 2);
});

test('the rules have no start before the database file has been run or while they are off', async () => {
  const read = data => loadAutomaticRules(database({ data, error: null }));
  assert.equal(await loadAutomaticRules(database({ data: null, error: { code: 'PGRST205', message: 'missing' } })), null);
  assert.equal(await read([]), null);
  assert.equal(await read([{ enabled: false, started_at: '2027-01-01T00:00:00Z' }]), null);
  const on = await read([{ enabled: true, started_at: '2027-01-01T00:00:00Z', limits: LIMITS }]);
  assert.equal(on.since, Date.parse('2027-01-01T00:00:00Z'));
  assert.equal(on.limits.returnWei.VTHO, 9n);
  await assert.rejects(read([{ enabled: true, started_at: '2027-01-01T00:00:00Z', limits: {} }]), /incomplete/u);
});

test('any other read problem is an error', async () => {
  await assert.rejects(applyAutomaticRules(database({ data: null, error: { code: '57014', message: 'timeout' } })), /timeout/u);
});

test('the offset runs with every check, also without a new judgement, and a missing database file is no error', async () => {
  const none = { data: [], error: null };
  const run = sync => applyAutomaticRules(database(none, { sync }), async () => {}, async () => {});
  assert.deepEqual(await run({ error: { code: 'PGRST202', message: 'missing' } }), {});
  await assert.rejects(run({ error: { code: '57014', message: 'timeout' } }), /timeout/u);
});

test('every announced rule has a plain reason', () => {
  const of = (...rules) => restrictionCause({ rules });
  assert.equal(of('SHARED_BROWSER', 'UPLINE_RETURN'), 'COINS');
  assert.equal(of('INVITER_PAID_AFTER_VOTE'), 'FUNDED');
  assert.equal(of('INVITER_B3TR_REPEATED'), 'FUNDED');
  assert.equal(of('MOVED_TOGETHER'), 'TOGETHER');
  assert.equal(of('FRIENDS_PAID_IN_A_ROW'), 'TOGETHER');
  assert.equal(of('SOMETHING_NEW'), null);
  assert.equal(restrictionCause(null), null);
});
