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
const { withCurrentAttempt, withoutProgress } = await import(url(
  compile('src/lib/notifications/currentAttemptProgress.ts'),
));

const firstTry = {
  invite_code: 'ABCDEFG',
  invitee_wallet: '0x1111111111111111111111111111111111111111',
  status: 'ACTIVATING',
  updated_at: '2027-01-02T03:00:00.000Z',
  activated_at: '2027-01-01T00:00:00.000Z',
  apps_completed: 3,
  apps_completed_at: '2027-01-02T00:00:00.000Z',
  vot3_converted: true,
  vot3_converted_at: '2027-01-02T01:00:00.000Z',
  vote_completed: false,
  vote_completed_at: null,
  reward_status: 'PENDING',
  ineligibility_check_id: null,
  ineligible_at: null,
  sybil_status: 'CLEAR',
  slot_released_at: null,
};
const attempt = (change = {}) => ({
  appsCompleted: 0, appsCompletedAt: null, vot3Converted: false,
  conversionAt: null, voteCompleted: false, ...change,
});
const seenAccepted = {
  highestStage: 1, dappProgressAcknowledged: 0, rewardReadyAcknowledgedAt: null,
};
const notice = (invitation) => derive({
  invitation, paidReward: null, rewardReady: null, readState: seenAccepted,
});

test('a restarted mission does not announce steps of the earlier try', () => {
  assert.equal(notice(firstTry)?.kind, 'VOT3_CONVERTED');
  assert.equal(notice(withCurrentAttempt(firstTry, attempt())), null);
});

test('steps of the current try are announced with their own time', () => {
  const at = '2027-01-12T00:00:00.000Z';
  const row = { ...firstTry, apps_completed: 1, vot3_converted: false };
  const result = notice(withCurrentAttempt(row, attempt({
    appsCompleted: 3, appsCompletedAt: at,
  })));
  assert.equal(result?.kind, 'DAPP_PROGRESS');
  assert.equal(result?.eventAt, at);
});

test('finished missions keep their own final evidence', () => {
  for (const change of [
    { status: 'COMPLETED', vote_completed: true },
    { status: 'UNDER_REVIEW', vote_completed: true },
    { status: 'CANCELLED' },
  ]) {
    const row = { ...firstTry, ...change };
    assert.equal(withCurrentAttempt(row, attempt()), row);
    assert.equal(withoutProgress(row), row);
  }
});

test('an unreadable current try announces no progress', () => {
  assert.equal(notice(withoutProgress(firstTry)), null);
  assert.equal(withCurrentAttempt(firstTry, undefined), firstTry);
});

test('the notification and operator routes read the current try', () => {
  for (const path of [
    'src/app/api/notifications/route.ts',
    'src/app/api/admin/participants/route.ts',
  ]) {
    const source = readFileSync(path, 'utf8');
    assert.match(source, /readMissionAttemptDisplays\(/);
    assert.match(source, /withCurrentAttempt\(/);
  }
  assert.match(
    readFileSync('src/app/api/admin/participants/route.ts', 'utf8'),
    /sybil_v2_referral_invalidations[\s\S]*\.eq\('status', 'ACTIVE'\)/,
  );
});
