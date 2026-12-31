import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fetchWithin } from '../src/lib/fetchWithin.ts';
import { claimWithLostAnswerRetry, createProgressReconciler, createMissionReadRecovery, createVoteSubmissionGate } from '../src/lib/memberScreenRecovery.ts';
import { fetchWalletProof, readWalletSessionAfterProof, submitWalletProofOnce, WalletProofDeliveryInterrupted } from '../src/lib/walletPostSign.ts';
import { createWalletAuthenticationGeneration, setActiveWalletAuthentication, clearActiveWalletAuthentication, setWalletSigning, walletSigningSince } from '../src/lib/walletAuthenticationCoordinator.ts';
import { memberRecoveryCopy } from '../src/lib/i18n/game/memberRecoveryCopy.ts';

const turn = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const pendingFetch = (_, init) => new Promise((resolve, reject) => {
  init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
});

for (const [path, ms] of [['session', 10_000], ['challenge', 15_000], ['verify', 30_000], ['ballot', 10_000]]) {
  test(path + ' unanswered request ends only at its deadline', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    t.mock.method(globalThis, 'fetch', pendingFetch);
    let ended = false;
    const result = fetchWithin(ms, '/api/' + path).catch((err) => { ended = true; throw err; });
    const rejected = assert.rejects(result, { name: 'AbortError' });
    t.mock.timers.tick(ms - 1);
    await turn();
    assert.equal(ended, false);
    t.mock.timers.tick(1);
    await rejected;
    assert.equal(ended, true);
  });
}

test('wallet-owned signing stays registered after five minutes; server stages have no signing timestamp', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1 });
  const generation = createWalletAuthenticationGeneration();
  let finish;
  const promise = new Promise(resolve => { finish = resolve; });
  setActiveWalletAuthentication({ walletAddress: 'wallet', promise, generation, cancel() {} });
  assert.equal(walletSigningSince('wallet'), undefined);
  setWalletSigning(generation, true);
  assert.equal(walletSigningSince('wallet'), 1);
  t.mock.timers.tick(300_000);
  assert.equal(walletSigningSince('wallet'), 1);
  assert.equal(walletSigningSince('other'), undefined);
  finish();
  await promise;
  setWalletSigning(generation, false);
  assert.equal(walletSigningSince('wallet'), undefined);
  clearActiveWalletAuthentication(promise);
});

for (const authenticated of [true, false]) {
  test('interrupted proof checks one session; authenticated=' + authenticated, async () => {
    let posts = 0, reads = 0;
    const result = submitWalletProofOnce({
      wallet: 'wallet', assertCurrent() {},
      send: async () => { posts++; throw new WalletProofDeliveryInterrupted(); },
      readSession: async () => { reads++; return { authenticated, walletAddress: 'wallet' }; },
    });
    if (authenticated) assert.equal(await result, null);
    else await assert.rejects(result, WalletProofDeliveryInterrupted);
    assert.deepEqual([posts, reads], [1, 1]);
  });
}

test('shared sync queues only one vote check, counts two failures, clears on success', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const controller = new AbortController();
  const answers = [];
  const states = [];
  const request = createProgressReconciler({ cooldownMs: 5_000, signal: controller.signal,
    sync: () => new Promise((resolve, reject) => answers.push({resolve, reject})),
    onState: state => states.push(state),
  });
  request();
  request();
  request('manual');
  request('manual');
  assert.equal(answers.length, 1);
  answers[0].reject(new Error('temporary'));
  await turn();
  assert.equal(states.at(-1).failed, false);
  t.mock.timers.tick(16_000);
  assert.equal(answers.length, 2);
  answers[1].reject(new Error('temporary'));
  await turn();
  assert.equal(states.at(-1).failed, true);
  request('manual');
  request('manual');
  t.mock.timers.tick(16_000);
  assert.equal(answers.length, 3);
  answers[2].resolve();
  await turn();
  assert.deepEqual(states.at(-1), { busy: false, failed: false });
  controller.abort();
  t.mock.timers.tick(60_000);
  assert.equal(answers.length, 3);
});

test('a confirmed vote waits only for the resume cooldown, also after a queued press', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const controller = new AbortController();
  let count = 0;
  const request = createProgressReconciler({ cooldownMs: 5_000, signal: controller.signal,
    sync: async () => { count++; }, onState: () => {},
  });
  request();
  await turn();
  request('manual');
  request('vote');
  t.mock.timers.tick(4_999);
  assert.equal(count, 1);
  t.mock.timers.tick(1);
  await turn();
  assert.equal(count, 2);
  t.mock.timers.tick(60_000);
  assert.equal(count, 2);
  controller.abort();
});

test('a wallet change during a claim leaves the waiting screen on both invite pages', () => {
  for (const file of ['InviteeClient', 'PermanentReferralClient']) {
    const source = readFileSync(new URL(`../src/components/${file}.tsx`, import.meta.url), 'utf8');
    assert.match(source, /claimController\.current\.abort\(\);[\s\S]{0,60}current = null;\s*setStep\(\(current\) => current === 'checking' \? 'wallet' : current\);/u);
  }
});

test('ambiguous claim is sent at most twice and the recovered reply is returned', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let count = 0;
  const payload = JSON.stringify({ outcome: 'already_claimed', inviteCode: 'FIXTURE' });
  t.mock.method(globalThis, 'fetch', async () => {
    if (++count === 1) throw new TypeError('connection dropped');
    return new Response(payload);
  });
  const response = await claimWithLostAnswerRetry('/claim', { method: 'POST' });
  assert.equal(count, 2);
  assert.deepEqual(await response.json(), JSON.parse(payload));
});

test('unreadable successful claim body retries once; explicit 4xx and 503 never retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let count = 0, status = 200;
  t.mock.method(globalThis, 'fetch', async () => {
    count++;
    return new Response('not json', { status });
  });
  await assert.rejects(claimWithLostAnswerRetry('/claim', { method: 'POST' }));
  assert.equal(count, 2);
  for (status of [400, 401, 409, 422, 429, 503]) {
    count = 0;
    assert.equal((await claimWithLostAnswerRetry('/claim', { method: 'POST' })).status, status);
    assert.equal(count, 1);
  }
});

test('home mission silently retries at 3s then 10s and stops on success', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let count = 0;
  const controller = new AbortController();
  const recovery = createMissionReadRecovery({ signal: controller.signal,
    read: async () => ++count < 3 ? 'retry' : 'done',
  });
  recovery.start();
  await turn();
  t.mock.timers.tick(2_999);
  assert.equal(count, 1);
  t.mock.timers.tick(1);
  await turn();
  assert.equal(count, 2);
  t.mock.timers.tick(9_999);
  assert.equal(count, 2);
  t.mock.timers.tick(1);
  await turn();
  assert.equal(count, 3);
  recovery.resume();
  assert.equal(count, 3);
});

test('home mission does not retry unauthorized; unmount cancels scheduled retries; resume retries exhausted reads', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const mode of ['unauthorized', 'cancel', 'resume']) {
    let count = 0;
    const controller = new AbortController();
    const recovery = createMissionReadRecovery({ signal: controller.signal,
      read: async () => { count++; return mode === 'unauthorized' ? 'unauthorized' : 'retry'; },
    });
    recovery.start();
    await turn();
    if (mode === 'cancel') controller.abort();
    t.mock.timers.tick(3_000);
    await turn();
    t.mock.timers.tick(10_000);
    await turn();
    assert.equal(count, mode === 'resume' ? 3 : 1);
    recovery.resume();
    await turn();
    assert.equal(count, mode === 'resume' ? 4 : 1);
    controller.abort();
  }
});

test('each of the 29 supported languages has its own recovery copy', () => {
  const locales = 'en ko zh zh-tw ja hi mr bn te es it nl de fr pt ro sv cs el ru tr ar arz ur id vi pcm sw ha'.split(' ');
  assert.equal(new Set(locales.map(locale => memberRecoveryCopy(locale).voteDelayed)).size, 29);
  assert.equal(new Set(locales.map(locale => memberRecoveryCopy(locale).progressFailed)).size, 29);
  assert.equal(memberRecoveryCopy('ko').recheck, '다시 확인');
});

test('a real bounded verify transport timeout reads session once without resending proof', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const urls = [];
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', (url, init) => {
    urls.push(url);
    return url.endsWith('/verify') ? pendingFetch(url, init) : Promise.resolve(Response.json({ authenticated: true, walletAddress: 'wallet' }));
  });
  const result = submitWalletProofOnce({
    wallet: 'wallet', assertCurrent() {},
    send: () => fetchWalletProof({ method: 'POST', signal: controller.signal }, () => new Error('invalid')),
    readSession: () => readWalletSessionAfterProof(controller.signal),
  });
  t.mock.timers.tick(30_000);
  assert.equal(await result, null);
  assert.deepEqual(urls, ['/api/auth/verify', '/api/auth/session']);
});

test('claim timeout is 60 seconds per try and cancellation does not retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let count = 0;
  t.mock.method(globalThis, 'fetch', (url, init) => { count++; return pendingFetch(url, init); });
  const result = claimWithLostAnswerRetry('/claim', { method: 'POST' });
  const failed = assert.rejects(result, { name: 'AbortError' });
  t.mock.timers.tick(59_999);
  await turn();
  assert.equal(count, 1);
  t.mock.timers.tick(1);
  await turn();
  assert.equal(count, 2);
  t.mock.timers.tick(60_000);
  await failed;
  assert.equal(count, 2);
  const controller = new AbortController();
  const cancelled = claimWithLostAnswerRetry('/claim', { method: 'POST', signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(count, 3);
});

test('only one vote starts across rapid taps and manual progress checks do not reopen the submission', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const gate = createVoteSubmissionGate();
  let transactions = 0, checks = 0;
  const clickVote = () => { if (gate.begin()) transactions++; };
  clickVote();
  clickVote();
  const controller = new AbortController();
  const recheck = createProgressReconciler({ cooldownMs: 5_000, signal: controller.signal,
    sync: async () => { checks++; }, onState() {},
  });
  t.mock.timers.tick(20_000);
  recheck(true);
  recheck(true);
  await turn();
  t.mock.timers.tick(16_000);
  await turn();
  clickVote();
  assert.equal(transactions, 1);
  assert.equal(checks, 2);
  controller.abort();
});
