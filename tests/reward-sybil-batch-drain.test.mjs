import test from 'node:test';
import assert from 'node:assert/strict';

import { drainBatches } from '../src/lib/sybil/v2/batchDrain.ts';

const counts = (attempted, failedOrPending = 0) => ({ attempted, clear: attempted - failedOrPending, watch: 0, hold: 0, failedOrPending });
const runs = list => { let i = 0; return { run: async () => list[i++], used: () => i }; };

test('full batches repeat until the queue is empty', async () => {
  const work = runs([counts(3), counts(3), counts(1), counts(3)]);
  assert.deepEqual(await drainBatches(work.run, 3, 4, 1000, () => 0), counts(7));
  assert.equal(work.used(), 3);
});

test('it stops on an unfinished item, at the run limit and when time is up', async () => {
  const failed = runs([counts(3, 1), counts(3)]);
  await drainBatches(failed.run, 3, 4, 1000, () => 0);
  assert.equal(failed.used(), 1);
  const long = runs(Array.from({ length: 9 }, () => counts(3)));
  await drainBatches(long.run, 3, 4, 1000, () => 0);
  assert.equal(long.used(), 4);
  let clock = 0;
  const slow = runs(Array.from({ length: 9 }, () => counts(3)));
  await drainBatches(slow.run, 3, 4, 1000, () => (clock += 600));
  assert.equal(slow.used(), 2);
});
