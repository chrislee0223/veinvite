import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  REWARD_ACTION_READ_TIMEOUT_MS, reconcileRewardClaimStateWithRetry,
} from '../src/lib/rewards/rewardClaimClient.ts';
import { LEGACY_CLAIM_TIMEOUT_MS, submitLegacyRewardClaim } from '../src/lib/rewards/legacyRewardClaimSubmission.ts';
import {
  createLatestScreenRead, readBallotAnswer, ballotAfterRead, ballotOnScreen,
  ballotForSubmission, noticeDeadlineDelay, noticeRefreshInterval,
  publicNetworkJson, MEMBER_READ_TIMEOUT_MS, BOUNDARY_REFRESH_MS, NORMAL_NOTICE_REFRESH_MS,
} from '../src/lib/memberScreenWaits.ts';
import { noticeOpen } from '../src/lib/rewards/roundRewardHistory.ts';

const turn = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const pendingFetch = (_, { signal }) => new Promise((resolve, reject) => {
  if (signal.aborted) reject(new DOMException('aborted', 'AbortError'));
  else signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
});
const code = 'ABCDEFG';

for (const accepted of [true, false]) {
  test('unanswered legacy claim: one POST, bounded read and released pending state; accepted=' + accepted, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    let posts = 0, reads = 0, busy = true;
    t.mock.method(globalThis, 'fetch', (url, init) => {
      if (url === '/api/rewards/claims') {
        posts++;
        assert.equal(init.method, 'POST');
        return pendingFetch(url, init);
      }
      assert.equal(url, '/api/notifications/reward-actions');
      reads++;
      return Promise.resolve(Response.json({ actions: [{ inviteCode: code, status: accepted ? 'QUEUED' : 'AWAITING_CLAIM' }] }));
    });
    const result = submitLegacyRewardClaim(code, 'try again', () => true).finally(() => { busy = false; });
    t.mock.timers.tick(LEGACY_CLAIM_TIMEOUT_MS - 1);
    await turn();
    assert.deepEqual([posts, reads, busy], [1, 0, true]);
    t.mock.timers.tick(1);
    const answer = await result;
    assert.equal(answer.kind, accepted ? 'ACCEPTED' : 'FAILED');
    if (!accepted) assert.equal(answer.message, 'try again');
    assert.deepEqual([posts, reads, busy], [1, 1, false]);
  });
}

test('ambiguous POST with unavailable confirmation stops after the existing read-only retry window', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let posts = 0, reads = 0;
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url === '/api/rewards/claims') { posts++; return pendingFetch(url, init); }
    reads++;
    return Promise.resolve(new Response('', { status: 503 }));
  });
  const result = submitLegacyRewardClaim(code, 'try again', () => true);
  t.mock.timers.tick(LEGACY_CLAIM_TIMEOUT_MS);
  await turn();
  assert.equal(reads, 1);
  for (let i = 0; i < 2; i++) { t.mock.timers.tick(450); await turn(); }
  assert.deepEqual(await result, { kind: 'FAILED', failureCode: 'network', message: 'try again' });
  assert.deepEqual([posts, reads], [1, 3]);
});

test('missing action is not acceptance; a stalled receipt and stalled action are bounded', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let reads = 0;
  const mock = t.mock.method(globalThis, 'fetch', (url, init) => {
    reads++;
    if (url === '/api/notifications/reward-actions') return Promise.resolve(Response.json({ actions: [] }));
    assert.equal(url, '/api/rewards/receipts?inviteCode=' + code);
    return pendingFetch(url, init);
  });
  const first = reconcileRewardClaimStateWithRetry(code, { attempts: 1 });
  await turn();
  assert.equal(reads, 2);
  t.mock.timers.tick(REWARD_ACTION_READ_TIMEOUT_MS);
  assert.deepEqual(await first, { kind: 'UNKNOWN' });
  mock.mock.mockImplementation(pendingFetch);
  const second = reconcileRewardClaimStateWithRetry(code, { attempts: 1 });
  t.mock.timers.tick(REWARD_ACTION_READ_TIMEOUT_MS);
  assert.deepEqual(await second, { kind: 'UNKNOWN' });
});

test('a confirmed receipt is acceptance, but wallet change stops reconciliation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let current = true, posts = 0, reads = 0;
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url === '/api/rewards/claims') { posts++; return pendingFetch(url, init); }
    reads++;
    return Promise.resolve(Response.json(url.includes('receipts') ? { receipts: [{ inviteCode: code }] } : { actions: [] }));
  });
  const first = submitLegacyRewardClaim(code, 'try again', () => current);
  t.mock.timers.tick(LEGACY_CLAIM_TIMEOUT_MS);
  assert.equal((await first).kind, 'ACCEPTED');
  assert.deepEqual([posts, reads], [1, 2]);
  const second = submitLegacyRewardClaim(code, 'try again', () => current);
  current = false;
  t.mock.timers.tick(LEGACY_CLAIM_TIMEOUT_MS);
  assert.deepEqual(await second, { kind: 'CANCELLED' });
  assert.deepEqual([posts, reads], [2, 2]);
});

test('latest activity read alone may publish even when a cancelled provider ignores abort', async () => {
  const reader = createLatestScreenRead();
  const replies = [], published = [];
  const read = signal => new Promise(resolve => replies.push({ signal, resolve }));
  const first = reader.run(read, value => published.push(value));
  const second = reader.run(read, value => published.push(value));
  assert.equal(replies[0].signal.aborted, true);
  replies[1].resolve({ met: true });
  await second;
  replies[0].resolve({ met: false });
  await first;
  assert.deepEqual(published, [{ met: true }]);
});

const ballot = roundId => ({ roundId, contract: '0x' + '1'.repeat(40), powerWei: '10',
  apps: [{ id: 'a', name: 'A' }], chosen: ['a'] });
test('explicit empty ballot clears choose, but sign/sent holds its own ballot; failure retains prior information', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const old = ballot(131), next = ballot(132), signal = new AbortController().signal;
  const mock = t.mock.method(globalThis, 'fetch', () => Promise.resolve(Response.json({ ballot: null })));
  const empty = await readBallotAnswer('wallet', signal);
  assert.deepEqual(empty, { kind: 'EMPTY' });
  assert.equal(ballotOnScreen(ballotAfterRead(old, empty), null), null);
  assert.equal(ballotOnScreen(ballotAfterRead(old, empty), old), old);
  assert.equal(ballotForSubmission(old, empty, ['a']), null);
  mock.mock.mockImplementation(() => Promise.resolve(new Response('', { status: 503 })));
  const failed = await readBallotAnswer('wallet', signal);
  assert.equal(ballotAfterRead(old, failed), old);
  assert.equal(ballotForSubmission(old, failed, ['a']), null);
  mock.mock.mockImplementation(() => Promise.resolve(Response.json({ ballot: next })));
  const fresh = await readBallotAnswer('wallet', signal);
  assert.equal(ballotAfterRead(old, fresh).roundId, 132);
  assert.equal(ballotOnScreen(ballotAfterRead(old, fresh), old), old);
  assert.equal(ballotForSubmission(old, fresh, ['a']), null);
  assert.equal(ballotForSubmission(next, fresh, ['a']).roundId, 132);
});

test('expired awaiting-boundary notice schedules no deadline renders and reads at most once in a minute', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 10_000 });
  const closes = new Date(9_000).toISOString();
  const notice = { closes, awaitingBoundary: true };
  let renders = 0, reads = 0, visible = true;
  function tickDeadline() {
    const delay = noticeDeadlineDelay(closes, Date.now());
    if (delay !== null) setTimeout(() => { renders++; tickDeadline(); }, delay);
  }
  tickDeadline();
  assert.equal(noticeRefreshInterval(closes, true, Date.now()), BOUNDARY_REFRESH_MS);
  const interval = setInterval(() => { if (visible) { reads++; renders++; } },
    noticeRefreshInterval(closes, true, Date.now()));
  t.mock.timers.tick(60_000);
  assert.equal(reads, 1);
  assert.equal(renders, 1);
  assert.equal(noticeOpen(notice, Date.now()), true);
  visible = false;
  t.mock.timers.tick(60_000);
  assert.equal(reads, 1);
  clearInterval(interval);
  assert.equal(noticeOpen({ closes }, Date.now()), false);
  assert.equal(noticeRefreshInterval(closes, false, Date.now()), NORMAL_NOTICE_REFRESH_MS);
  assert.equal(noticeDeadlineDelay(new Date(Date.now() + 500).toISOString(), Date.now()), 550);
});

test('public network timeout reaches failure, cancellation stays quiet, and next read can succeed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const reader = createLatestScreenRead();
  const published = [], errors = [];
  const mock = t.mock.method(globalThis, 'fetch', pendingFetch);
  const read = signal => publicNetworkJson('/api/network/public', signal);
  let request = reader.run(read, value => published.push(value), error => errors.push(error.name));
  t.mock.timers.tick(MEMBER_READ_TIMEOUT_MS - 1);
  await turn();
  assert.deepEqual(errors, []);
  t.mock.timers.tick(1);
  await request;
  assert.deepEqual(errors, ['AbortError']);
  request = reader.run(read, value => published.push(value), error => errors.push(error.name));
  reader.cancel();
  await request;
  assert.deepEqual(errors, ['AbortError']);
  mock.mock.mockImplementation(() => Promise.resolve(Response.json({ ready: true })));
  await reader.run(read, value => published.push(value), error => errors.push(error.name));
  assert.deepEqual(published, [{ ready: true }]);
});

test('screen integrations use the bounded shared code and retain the existing recovery paths', () => {
  const read = path => readFileSync(path, 'utf8');
  for (const path of ['src/components/HomeClient.tsx', 'src/components/RestrictedApprovedRewardClaims.tsx']) {
    const code = read(path);
    assert.match(code, /await submitLegacyRewardClaim\(/);
    assert.match(code, /finally \{[\s\S]*?setClaimPendingCode\(null\)/);
  }
  assert.match(read('src/components/game/VoteActivity.tsx'), /reader\.run\(/);
  assert.match(read('src/components/game/VoteBallot.tsx'), /ballotForSubmission\(ballot, await refreshBallot\(\), chosen\)/);
  assert.match(read('src/hooks/useRoundRewardNotice.ts'), /noticeDeadlineDelay\(closes,Date\.now\(\)\)/);
  assert.match(read('src/components/MultilevelClaims.tsx'), /wait=BOUNDARY_REFRESH_MS/);
  const network = read('src/components/PublicNetworkExplorer.tsx');
  assert.match(network, /return publicNetworkJson<T>\(url, signal\)/);
  assert.match(network, /if \(signal\?\.aborted \|\| serial !== requestSerialRef\.current\) return;\n\s*const code[^\n]*\n\s*setState\('error'\)/);
  assert.match(network, /if \(serial === requestSerialRef\.current\) setPending\(null\)/);
});
