import assert from 'node:assert/strict';
import test from 'node:test';
import { communityTotals } from '../src/lib/rewards/communityTotals.ts';

test('totals are shown only when the active number is a part of the whole', () => {
  assert.deepEqual(communityTotals({ joined: 8, active: 1 }), { joined: 8, active: 1 });
  assert.deepEqual(communityTotals({ joined: 0, active: 0, wallet: 'x' }), { joined: 0, active: 0 });
  for (const bad of [null, undefined, {}, { joined: 1, active: 2 }, { joined: -1, active: -1 }, { joined: '8', active: 1 }, { joined: 1.5, active: 1 }])
    assert.equal(communityTotals(bad), undefined);
});
