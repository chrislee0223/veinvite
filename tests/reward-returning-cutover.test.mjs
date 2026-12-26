import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {completedBeforeCutover, decideReturningCutover} from '../src/lib/rewards/returningMissionCutoverPolicy.ts';

const FIRST = 1300;
const start = (round) => round * 10; // round 130 starts at block 1300
const steps = (vote, from = 1200, apps = 3) => [
  ...Array.from({length: apps}, (_, n) => ({event_type: 'DAPP_REWARD', app_id: 'a' + n, block_number: from + n})),
  {event_type: 'VOT3_CONVERSION', app_id: null, block_number: from + 4},
  ...(vote === null ? [] : [{event_type: 'ALLOCATION_VOTE', app_id: null, block_number: vote}]),
];
const decide = (over = {}, events = () => []) => {
  const read = [];
  return decideReturningCutover({
    firstBlock: FIRST, finalizedBlock: 1305, currentRoundId: 130, originalRoundId: 128,
    latestAttemptRoundId: null, firstAutomaticRoundId: 100, activationBlock: 1283,
    readRoundStart: async (round) => start(round),
    readProof: async (window) => { read.push(window); return {events: events(window), finalizedThroughBlock: 1305}; },
    ...over,
  }).then((decision) => ({decision, read}));
};

test('the last old block counts and the first new block does not', () => {
  assert.equal(completedBeforeCutover(steps(FIRST - 1), FIRST), true);
  assert.equal(completedBeforeCutover(steps(FIRST), FIRST), false);
  assert.equal(completedBeforeCutover(steps(null), FIRST), false);
  assert.equal(completedBeforeCutover(steps(FIRST - 1, 1200, 2), FIRST), false);
  const late = steps(1250); late[2].block_number = FIRST;
  assert.equal(completedBeforeCutover(late, FIRST), false, 'the third dApp came after the vote and too late');
});

test('the old rules stay until the boundary block is final', async () => {
  const {decision, read} = await decide({finalizedBlock: FIRST - 1});
  assert.deepEqual(decision, {action: 'KEEP_CURRENT_RULES', reason: 'BEFORE_CUTOVER'});
  assert.equal(read.length, 0);
});

test('an unfinished original mission is closed with the evidence that was read', async () => {
  const {decision, read} = await decide({}, () => steps(null));
  assert.equal(decision.action, 'CLOSE');
  assert.deepEqual(read, [{dappRoundId: 128, attemptStartBlock: 1283, originalActivation: true}]);
  assert.equal(decision.windows[0].startBlock, 1283);
  assert.equal(decision.finalizedBlock, 1305);
});

test('a vote made just before the boundary but collected later is kept', async () => {
  assert.deepEqual((await decide({}, () => steps(FIRST - 1))).decision,
    {action: 'KEEP_CURRENT_RULES', reason: 'COMPLETED_BEFORE_CUTOVER'});
});

test('windows the sweep had not opened yet are checked, those of the new round are not', async () => {
  const input = {originalRoundId: 122, latestAttemptRoundId: 124, currentRoundId: 131};
  const {read} = await decide(input);
  assert.deepEqual(read.map((w) => w.dappRoundId), [124, 126, 128]);
  assert.ok(read.every((w) => !w.originalActivation && w.attemptStartBlock === start(w.dappRoundId)));
  const kept = await decide(input, (w) => w.dappRoundId === 128 ? steps(1295, 1280) : []);
  assert.equal(kept.decision.reason, 'COMPLETED_BEFORE_CUTOVER');
});

test('missing evidence never ends a mission', async () => {
  await assert.rejects(decide({readProof: async () => { throw new Error('node down'); }}), /node down/);
  const behind = await decide({readProof: async () => ({events: [], finalizedThroughBlock: FIRST - 1})});
  assert.deepEqual(behind.decision, {action: 'WAIT', reason: 'NOT_FINALIZED'});
  const gap = await decide({originalRoundId: 102, latestAttemptRoundId: 104});
  assert.deepEqual(gap.decision, {action: 'WAIT', reason: 'TOO_MANY_WINDOWS'});
});

test('the sweep decides before it records progress, and both entry routes explain the refusal', () => {
  const sweep = readFileSync('src/lib/rewards/missionAutoResetSweep.ts', 'utf8');
  assert.ok(sweep.indexOf('await settleReturningCutover(') > sweep.indexOf("'try_acquire_operator_lock'"));
  assert.ok(sweep.indexOf('await settleReturningCutover(') < sweep.indexOf("'record_mission_auto_reset_progress_v1'"));
  for (const route of ['invites/[code]', 'referral-links/[key]']) {
    assert.match(readFileSync(`src/app/api/${route}/claim/route.ts`, 'utf8'),
      /if \(isReturningEntryClosed\((claimError|error)\)\) \{\s*return NextResponse\.json\(\{outcome:'active_existing_user'/);
  }
});
