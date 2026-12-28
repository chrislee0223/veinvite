import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const url = (code) =>
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const compile = (path) => ts.transpileModule(readFileSync(path, 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const base = url(compile('src/lib/notifications/inviteNotificationState.ts'));
const { deriveUnreadInviteNotificationV2: derive } = await import(url(
  compile('src/lib/notifications/inviteNotificationStateV2.ts')
    .replaceAll("'./inviteNotificationState'", `'${base}'`),
));

const done = {
  invite_code: 'ABCDEFG',
  invitee_wallet: '0x1111111111111111111111111111111111111111',
  status: 'COMPLETED',
  updated_at: '2027-01-02T03:00:00.000Z',
  activated_at: '2027-01-01T00:00:00.000Z',
  apps_completed: 3,
  apps_completed_at: '2027-01-02T00:00:00.000Z',
  vot3_converted: true,
  vot3_converted_at: '2027-01-02T01:00:00.000Z',
  vote_completed: true,
  vote_completed_at: '2027-01-02T02:00:00.000Z',
  reward_status: 'PENDING',
  ineligibility_check_id: null,
  ineligible_at: null,
  sybil_status: 'CLEAR',
  slot_released_at: '2027-01-02T03:00:00.000Z',
};
const unread = {
  highestStage: 1, dappProgressAcknowledged: 0, rewardReadyAcknowledgedAt: null,
};
const notice = (change = {}, readState = unread) => derive({
  invitation: { ...done, ...change }, paidReward: null, rewardReady: null, readState,
});

test('tells the inviter once that a five-level friend finished, without an amount', () => {
  const result = notice();
  assert.equal(result?.kind, 'REWARD_READY');
  assert.equal(result?.rewardAmountWei, null);
  assert.equal(result?.eventAt, done.vote_completed_at);
  assert.equal(notice({}, {
    ...unread, highestStage: 4, rewardReadyAcknowledgedAt: '2027-01-02T04:00:00.000Z',
  }), null);
});

test('stays silent while the final check runs or a reservation is still expected', () => {
  assert.equal(notice({ slot_released_at: null }), null);
  assert.equal(notice({ sybil_status: 'REVIEW' }), null);
  assert.equal(notice({ status: 'UNDER_REVIEW' }), null);
  assert.equal(notice({ reward_status: 'ELIGIBLE' }), null);
});

test('a notice without an amount explains the round instead of a claim', () => {
  for (const path of [
    'src/components/InviteNotificationSurfaceV2.tsx',
    'src/components/UnifiedInviteNotificationHistoryCenter.tsx',
  ]) assert.match(readFileSync(path, 'utf8'), /roundRewardCopy\(locale\)\.guideBody/u);
  assert.match(readFileSync('src/app/api/notifications/route.ts', 'utf8'),
    /slot_released_at/u);
});
