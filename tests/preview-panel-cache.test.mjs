import assert from 'node:assert/strict';
import test from 'node:test';

import { keptPanel, ranksQuery, readPanel, statsQuery, warmPanel } from '../src/lib/rewards/previewPanelCache.ts';

const later = (ms) => new Date(Date.now() + ms).toISOString();
function answerWith(body, status = 200) {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response(JSON.stringify(body), { status }); };
  return () => calls;
}

test('a panel read ahead is there at once and is not asked for twice', async () => {
  const query = ranksQuery(false, false);
  const calls = answerWith({ round: 131, rows: [] });
  await Promise.all([warmPanel(query), readPanel(query), readPanel(query)]);
  assert.equal(calls(), 1);
  assert.equal(keptPanel(query)?.data.round, 131);
  await warmPanel(query);
  assert.equal(calls(), 1);
});

test('an amount is never kept past the end of its round', async () => {
  const query = 'panel=pool';
  answerWith({ round: 131, state: 'READY', pool: '5', successes: 1, closes: later(40) });
  await readPanel(query);
  assert.ok(keptPanel(query));
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(keptPanel(query), undefined);
});

test('a failed or malformed answer is not kept', async () => {
  const query = statsQuery('0x1', '0x1');
  answerWith({ round: 131, levels: null, poolState: 'READY', closes: later(1000) });
  await assert.rejects(readPanel(query));
  answerWith({}, 503);
  await warmPanel(query);
  assert.equal(keptPanel(query), undefined);
});

test('two wallets never share an answer', () => {
  assert.notEqual(statsQuery('0x1', '0x1'), statsQuery('0x2', '0x2'));
});
