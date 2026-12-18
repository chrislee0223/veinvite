import assert from 'node:assert/strict';
import test from 'node:test';
import { isFiveLevelOnboarding } from '../src/lib/rewards/multilevelCutover.ts';

test('a retry after cutover keeps its original mission terms', () => {
  assert.equal(isFiveLevelOnboarding(128, 129, 130, 99, 100), false);
  assert.equal(isFiveLevelOnboarding(129, 129, 130, 99, 100), false);
  assert.equal(isFiveLevelOnboarding(129, 129, 130, 100, 100), true);
  assert.equal(isFiveLevelOnboarding(129, 129, 130, 101, 100), true);
  assert.equal(isFiveLevelOnboarding(129, 129, 130, null, 100), false);
  assert.equal(isFiveLevelOnboarding(129, 129, 130, 101, null), false);
});

test('missing activation, unknown history and impossible round order fail closed', () => {
  for (const args of [[129,null,130], [null,129,130], [131,129,130], [129,0,130]]) {
    assert.equal(isFiveLevelOnboarding(...args, 101, 100), false);
  }
});
