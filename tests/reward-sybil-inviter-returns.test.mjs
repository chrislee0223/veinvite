import test from 'node:test';
import assert from 'node:assert/strict';

import { applyInviterReturns } from '../src/lib/sybil/v2/inviterReturns.ts';

const database = (read, answers = {}) => {
  const called = [];
  const query = { select: () => query, order: () => query, limit: async () => read };
  return { called, from: () => query, rpc: async (name, { p_code }) => (called.push([name, p_code]), answers[p_code]) };
};

test('nothing happens before the database rule is installed', async () => {
  const db = database({ data: null, error: { code: 'PGRST205', message: 'missing' } });
  assert.deepEqual(await applyInviterReturns(db), {});
  assert.equal(db.called.length, 0);
});

test('one failure does not stop the others, and is reported', async () => {
  const rows = { data: [{ invite_code: 'AAA2222' }, { invite_code: 'BBB2222' }], error: null };
  const good = database(rows, { AAA2222: { data: 'RESTRICTED', error: null }, BBB2222: { data: 'RESTRICTED', error: null } });
  assert.deepEqual(await applyInviterReturns(good), { RESTRICTED: 2 });
  const bad = database(rows, { AAA2222: { data: null, error: { message: 'x' } }, BBB2222: { data: 'INVALIDATED', error: null } });
  await assert.rejects(applyInviterReturns(bad), /failed for 1/u);
  assert.equal(bad.called.length, 2);
});

test('any other read problem is an error', async () => {
  await assert.rejects(applyInviterReturns(database({ data: null, error: { code: '57014', message: 'timeout' } })), /timeout/u);
});
