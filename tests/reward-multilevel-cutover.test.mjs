import assert from 'node:assert/strict';
import test from 'node:test';
import { isFiveLevelOnboarding, onboardingTerms } from '../src/lib/rewards/multilevelCutover.ts';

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

test('an earlier mission completed after cutover counts for the leader only', () => {
  // First five-level round 129 starts at time 100. A mission is completed by the vote in dappRound + 1.
  assert.equal(onboardingTerms(128, 129, 128, 99, 100), 'LEADER_ONLY');
  assert.equal(onboardingTerms(126, 129, 130, 50, 100), 'LEADER_ONLY');
  assert.equal(onboardingTerms(129, 129, 129, 100, 100), 'FULL');
  assert.equal(onboardingTerms(127, 129, 127, 50, 100), null, 'completed before cutover');
  assert.equal(onboardingTerms(128, 129, 129, 100, 100), null, 'round and time disagree');
  assert.equal(onboardingTerms(129, 129, 129, 99, 100), null, 'round and time disagree');
  assert.equal(onboardingTerms(null, 129, 129, 99, 100), null);
  assert.equal(onboardingTerms(128, 129, 129, 99, null), null);
});
