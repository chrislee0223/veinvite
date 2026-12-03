import assert from 'node:assert/strict';
import test from 'node:test';

import {
  appOverlap,
  hasHighSignal,
  intervalsSimilar,
  isFinalizedVoteCheckpoint,
  isCurrentMissionBehaviorStale,
  normalizeWallet,
  safeEligibilityRound,
  safeError,
  safeNonNegativeBlock,
  safePositiveBlock,
  safeRevision,
  sequentialWalletSwitchGapSeconds,
  unique,
} from '../src/lib/sybil/v2/pipelinePrimitives.ts';

test('Sybil block and revision parsing preserves strict integer boundaries', () => {
  assert.equal(safePositiveBlock(1), 1);
  assert.equal(safePositiveBlock('42'), 42);
  assert.equal(safePositiveBlock(0), null);
  assert.equal(safePositiveBlock(-1), null);
  assert.equal(safePositiveBlock('1.5'), null);
  assert.equal(safePositiveBlock('nope'), null);

  assert.equal(safeNonNegativeBlock(0), 0);
  assert.equal(safeNonNegativeBlock('0'), 0);
  assert.equal(safeNonNegativeBlock(null), null);
  assert.equal(safeNonNegativeBlock(undefined), null);
  assert.equal(safeNonNegativeBlock(''), null);
  assert.equal(safeNonNegativeBlock('   '), null);
  assert.equal(safeNonNegativeBlock(-1), null);


  assert.equal(
    isFinalizedVoteCheckpoint({
      voteCompleted: false,
      voteBlock: null,
      finalizedBlock: 100,
    }),
    false,
  );
  assert.equal(
    isFinalizedVoteCheckpoint({
      voteCompleted: false,
      voteBlock: 0,
      finalizedBlock: 100,
    }),
    false,
  );
  assert.equal(
    isFinalizedVoteCheckpoint({
      voteCompleted: true,
      voteBlock: null,
      finalizedBlock: 100,
    }),
    false,
  );
  assert.equal(
    isFinalizedVoteCheckpoint({
      voteCompleted: true,
      voteBlock: 101,
      finalizedBlock: 100,
    }),
    false,
  );
  assert.equal(
    isFinalizedVoteCheckpoint({
      voteCompleted: true,
      voteBlock: 100,
      finalizedBlock: 100,
    }),
    true,
  );
  assert.equal(safeRevision(0), 0);
  assert.equal(safeRevision('7'), 7);
  assert.equal(safeRevision(null), 0);
  assert.equal(safeRevision(undefined), null);
  assert.equal(safeRevision('7.5'), null);
});

test('Sybil error and wallet normalization stay bounded and canonical', () => {
  assert.equal(
    normalizeWallet('  0xABCdef  '),
    '0xabcdef',
  );

  const longError = new Error('x'.repeat(1500));
  assert.equal(safeError(longError).length, 1000);
  assert.equal(safeError('plain'), 'plain');
});

test('unique preserves first-seen order', () => {
  assert.deepEqual(
    unique(['a', 'b', 'a', 'c', 'b']),
    ['a', 'b', 'c'],
  );
});

test('mission interval similarity preserves absolute and relative thresholds', () => {
  assert.equal(
    intervalsSimilar([1000, 2000], [1100, 2100]),
    true,
  );
  assert.equal(
    intervalsSimilar([1000], [1600]),
    false,
  );
  assert.equal(
    intervalsSimilar([1000], [1000, 1100]),
    false,
  );
  assert.equal(
    intervalsSimilar([], []),
    false,
  );
  assert.equal(
    intervalsSimilar(['bad'], [100]),
    false,
  );
});

test('app overlap remains Jaccard similarity over distinct app ids', () => {
  assert.equal(appOverlap([], []), 0);
  assert.equal(
    appOverlap(['a', 'b'], ['a', 'b']),
    1,
  );
  assert.equal(
    appOverlap(['a', 'b', 'c'], ['b', 'c', 'd']),
    0.5,
  );
  assert.equal(
    appOverlap(['a', 'a'], ['a']),
    1,
  );
});

test('high-signal lookup requires matching code, HIGH strength, and positive score', () => {
  const signals = [
    { code: 'A', strength: 'MEDIUM', score: 100 },
    { code: 'B', strength: 'HIGH', score: 0 },
    { code: 'C', strength: 'HIGH', score: 1 },
  ];

  assert.equal(hasHighSignal(signals, 'A'), false);
  assert.equal(hasHighSignal(signals, 'B'), false);
  assert.equal(hasHighSignal(signals, 'C'), true);
  assert.equal(hasHighSignal(signals, 'D'), false);
});

test('eligibility round parsing remains strict and positive', () => {
  assert.equal(safeEligibilityRound(1), 1);
  assert.equal(safeEligibilityRound('118'), 118);
  assert.equal(safeEligibilityRound(0), null);
  assert.equal(safeEligibilityRound(-1), null);
  assert.equal(safeEligibilityRound('0'), null);
  assert.equal(safeEligibilityRound(' 118 '), null);
  assert.equal(safeEligibilityRound('1.5'), null);
  assert.equal(safeEligibilityRound(null), null);
});

test('same-client wallet switching preserves sequential and overlap timing semantics', () => {
  assert.equal(
    sequentialWalletSwitchGapSeconds({
      leftFirstSeenAt: '2026-09-29T10:00:00.000Z',
      leftLastSeenAt: '2026-09-29T10:05:00.000Z',
      rightFirstSeenAt: '2026-09-29T10:07:30.000Z',
      rightLastSeenAt: '2026-09-29T10:10:00.000Z',
    }),
    150,
  );

  assert.equal(
    sequentialWalletSwitchGapSeconds({
      leftFirstSeenAt: '2026-09-29T10:08:00.000Z',
      leftLastSeenAt: '2026-09-29T10:10:00.000Z',
      rightFirstSeenAt: '2026-09-29T10:00:00.000Z',
      rightLastSeenAt: '2026-09-29T10:06:30.000Z',
    }),
    90,
  );

  assert.equal(
    sequentialWalletSwitchGapSeconds({
      leftFirstSeenAt: '2026-09-29T10:00:00.000Z',
      leftLastSeenAt: '2026-09-29T10:10:00.000Z',
      rightFirstSeenAt: '2026-09-29T10:05:00.000Z',
      rightLastSeenAt: '2026-09-29T10:15:00.000Z',
    }),
    0,
  );

  assert.equal(
    sequentialWalletSwitchGapSeconds({
      leftFirstSeenAt: 'invalid',
      leftLastSeenAt: '2026-09-29T10:10:00.000Z',
      rightFirstSeenAt: '2026-09-29T10:05:00.000Z',
      rightLastSeenAt: '2026-09-29T10:15:00.000Z',
    }),
    null,
  );
});


test('current mission overrides immutable original 3/3 for all retry stages', () => {
  const original = { originalApps: 3, originalCompletedAt: '2026-10-01T00:00:00Z',
    assessedAt: '2026-11-29T00:00:00Z', completedChecks: [], assessedRetryAttemptNo: 1 };
  for (const appsCompleted of [0,1,2]) {
    assert.equal(isCurrentMissionBehaviorStale({...original,
      retry:{attemptNo:1,appsCompleted,appsCompletedAt:null}}),false);
  }
  assert.equal(isCurrentMissionBehaviorStale(original),true);
  assert.equal(isCurrentMissionBehaviorStale({...original,originalApps:0}),false);
});

test('third dApp freshness requires current attempt revision, current timestamp and behavior check', () => {
  const now = '2026-12-02T01:00:00Z';
  const retry = {attemptNo:2, appsCompleted:3, appsCompletedAt:'2026-12-02T00:00:00Z'};
  const current = {originalApps:3,originalCompletedAt:'2026-10-01T00:00:00Z',
    retry, assessedAt:now, completedChecks:['MISSION_BEHAVIOR'], assessedRetryAttemptNo:2};
  assert.equal(isCurrentMissionBehaviorStale(current),false);
  assert.equal(isCurrentMissionBehaviorStale({...current,assessedRetryAttemptNo:1}),true);
  assert.equal(isCurrentMissionBehaviorStale({...current,assessedRetryAttemptNo:null}),true);
  assert.equal(isCurrentMissionBehaviorStale({...current,assessedAt:'2026-12-01T23:59:59Z'}),true);
  assert.equal(isCurrentMissionBehaviorStale({...current,assessedAt:null}),true);
  assert.equal(isCurrentMissionBehaviorStale({...current,completedChecks:[]}),true);
  assert.equal(isCurrentMissionBehaviorStale({...current,retry:undefined}),false);
  assert.equal(isCurrentMissionBehaviorStale({...current,retry:undefined,
    originalCompletedAt:'2026-12-02T02:00:00Z'}),true);
  assert.equal(isCurrentMissionBehaviorStale({...current,originalApps:0}),false);
  assert.equal(isCurrentMissionBehaviorStale({...current,originalApps:0,completedChecks:[]}),true);
});
