import assert from 'node:assert/strict';
import test from 'node:test';
import { isFiveLevelOnboarding } from '../src/lib/rewards/multilevelCutover.ts';

test('a retry after cutover keeps its original mission terms', () => {
  assert.equal(isFiveLevelOnboarding(128, 129, 130), false);
  assert.equal(isFiveLevelOnboarding(129, 129, 130), true);
});

test('missing activation, unknown history and impossible round order fail closed', () => {
  for (const args of [[129,null,130], [null,129,130], [131,129,130], [129,0,130]]) {
    assert.equal(isFiveLevelOnboarding(...args), false);
  }
});
