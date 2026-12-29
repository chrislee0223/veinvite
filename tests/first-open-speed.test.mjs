import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

import { HOME_PREFETCH_SCRIPT, takeEarlyHomeReads } from '../src/lib/homeStartupPrefetch.ts';
import { MAINNET_GENESIS_BLOCK, answerGenesisLocally } from '../src/lib/vechainGenesisFetch.ts';

const WALLET = '0x1111111111111111111111111111111111111111';
const POOL = '/api/rewards/multilevel/claims?panel=pool';
const OWN = '/api/rewards/multilevel/claims?wallet=' + WALLET;
const OTHER = '0x2222222222222222222222222222222222222222';

function open({ path = '/', source = 'veworld', account = WALLET, respond } = {}) {
  const calls = [];
  const window = {};
  const store = { 'dappkit@vechain/v2/source': source, 'dappkit@vechain/v2/account': account };
  vm.runInNewContext(HOME_PREFETCH_SCRIPT, {
    window, Date, AbortController, setTimeout: () => 0,
    location: { pathname: path },
    localStorage: { getItem: (key) => store[key] ?? null },
    fetch: (url, init) => { calls.push([url, init]); return respond(url); },
  });
  globalThis.window = window;
  return { calls, window };
}
const json = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const good = (url) => json(url.startsWith('/api/invites') ? { invites: [] } : { referralLink: { key: 'abc' } });

test('a returning wallet reads its invites and link early, with plain GETs, once', async () => {
  const { calls } = open({ respond: good });
  assert.deepEqual(calls.map(([url]) => url), [POOL, `/api/invites?inviter=${WALLET}`,
    `/api/referral-links?inviter=${WALLET}`, OWN, OWN + '&panel=history', `/api/invites/mine?wallet=${WALLET}`,
    '/api/auth/restriction', '/api/legal/consent']);
  assert.equal(calls.find(([url]) => url === '/api/auth/restriction')[1].headers['X-VeInvite-Expected-Wallet'], WALLET);
  for (const [, init] of calls) {
    assert.equal(init.method, undefined);
    assert.equal(init.cache, 'no-store');
  }
  const early = takeEarlyHomeReads(WALLET.toUpperCase().replace('0X', '0x'));
  assert.deepEqual(await (await early.invites).json(), { invites: [] });
  assert.equal((await (await early.link).json()).referralLink.key, 'abc');
  assert.equal(takeEarlyHomeReads(WALLET), null);
});

test('newcomers only read the public pool early, and other pages read nothing', () => {
  for (const options of [{ account: null }, { source: 'wallet-connect' }, { account: 'x' }]) {
    assert.deepEqual(open({ ...options, respond: good }).calls.map(([url]) => url), [POOL]);
  }
  assert.equal(open({ path: '/r/abc', respond: good }).calls.length, 0);
});

test('the own panels of Home are there for the first paint, once, and only for that wallet', async () => {
  let turn = 0;
  const load = async (options) => {
    open(options);
    const panels = await import('../src/lib/homeOwnPanels.ts?turn=' + turn++);
    await new Promise((resolve) => setTimeout(resolve, 5));
    return panels;
  };
  const rounds = (url) => json(url === OWN ? { rows: [], after: null, rounds: [] } : { mission: null });

  const first = await load({ respond: rounds });
  assert.equal(globalThis.window.__veinviteEarlyOwn, undefined);
  assert.equal(first.peekOwnPanel('rounds', OTHER), null);
  assert.deepEqual(first.peekOwnPanel('rounds', WALLET.toUpperCase().replace('0X', '0x')).rounds, []);
  assert.deepEqual((await first.takeOwnPanel('rounds', WALLET)).rounds, []);
  assert.equal(first.peekOwnPanel('rounds', WALLET), null);
  assert.equal(first.takeOwnPanel('rounds', WALLET), null);
  assert.equal(first.takeOwnPanel('mission', OTHER), null);

  for (const respond of [() => json({ error: 'x' }, 401), () => Promise.reject(new Error('offline'))]) {
    const refused = await load({ respond });
    assert.equal(refused.peekOwnPanel('rounds', WALLET), null);
    assert.equal(await refused.takeOwnPanel('rounds', WALLET), null);
  }
  const none = await load({ account: null, respond: rounds });
  assert.equal(none.takeOwnPanel('rounds', WALLET), null);
});

test('an early check only ever counts as a clear yes for the same wallet', async () => {
  const clear = { authenticated: true, restricted: false, restrictionKind: null };
  const given = { accepted: true, walletAddress: WALLET };
  const cases = [
    [clear, given, 200, true, true],
    [{ ...clear, restricted: true, restrictionKind: 'BLACKLIST' }, { ...given, accepted: false }, 200, false, false],
    [{ ...clear, authenticated: false }, { ...given, walletAddress: OTHER }, 200, false, false],
    [{ ...clear, restrictionKind: 'NEW_KIND' }, { accepted: true }, 200, false, false],
    [clear, given, 401, false, false],
  ];
  for (const [index, [access, consent, status, open_, agreed]] of cases.entries()) {
    open({ respond: (url) => json(url.includes('consent') ? consent : access, status) });
    const panels = await import('../src/lib/homeOwnPanels.ts?check=' + index);
    assert.equal(await panels.earlyAccessIsClear(WALLET), open_);
    assert.equal(await panels.earlyConsentIsGiven(WALLET), agreed);
    assert.equal(await panels.earlyAccessIsClear(WALLET), false);
  }
});

test('another wallet, a late result or a refusal never reaches Home', async () => {
  open({ respond: good });
  assert.equal(takeEarlyHomeReads(OTHER), null);

  const { window } = open({ respond: good });
  window.__veinviteEarlyHome.at -= 60_000;
  assert.equal(takeEarlyHomeReads(WALLET), null);

  for (const respond of [() => json({ error: 'x' }, 403), () => Promise.reject(new Error('offline'))]) {
    open({ respond });
    const early = takeEarlyHomeReads(WALLET);
    assert.equal(await early.invites, null);
    assert.equal(await early.link, null);
  }
});

test('a wallet without a link falls back to the normal ensure-link request', async () => {
  open({ respond: (url) => json(url.startsWith('/api/invites') ? { invites: [] } : { referralLink: null }) });
  assert.equal(await takeEarlyHomeReads(WALLET).link, null);
  const loader = await readFile(new URL('../src/hooks/useHomeStartupLoader.ts', import.meta.url), 'utf8');
  assert.match(loader, /quiet \|\| manualRetry \? null : takeEarlyHomeReads\(requestWallet\)/);
  assert.match(loader, /early\.invites\.then\(\(response\) => response \?\? readInvites\(\)\)/);
  assert.match(loader, /early\.link\.then\(\(response\) => response \?\? ensureLink\(\)\)/);
});

test('the pool read early is on hand before Home asks, and is only a head start', async () => {
  const pool = (round, ms = 60_000) => ({ round, state: 'READY', pool: '0', successes: 0,
    sharedBefore: round === 131, closes: new Date(Date.now() + ms).toISOString() });
  let load = 0;
  // Each load is a freshly opened app.
  const start = () => import(`../src/lib/rewards/previewPanelCache.ts?open=${load += 1}`);
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); return json(pool(132)); };
  const settle = () => new Promise((done) => setTimeout(done, 20));

  open({ account: null, respond: () => json(pool(131)) });
  let cache = await start();
  await settle();
  assert.equal(cache.keptPanel('panel=pool').data.sharedBefore, true);
  assert.equal(asked.length, 0);
  // The next question goes to the server, which already answers for round 132.
  assert.equal((await cache.readPanel('panel=pool')).round, 132);
  assert.equal(cache.keptPanel('panel=pool').data.sharedBefore, false);

  // Refused: the normal request follows. Round already over: nothing is shown from it.
  for (const [respond, expected] of [[() => json({}, 503), 132], [() => json(pool(131, -1)), undefined]]) {
    open({ account: null, respond });
    cache = await start();
    await settle();
    assert.equal(cache.keptPanel('panel=pool')?.data.round, expected);
  }
  delete globalThis.window;
});

test('only the mainnet genesis read is answered locally', async () => {
  const sent = [];
  const fetchLocal = answerGenesisLocally(async (input) => { sent.push(input); return new Response('{}'); });
  const genesis = await (await fetchLocal('https://mainnet.vechain.org/blocks/0')).json();
  assert.deepEqual(genesis, MAINNET_GENESIS_BLOCK);
  assert.equal(genesis.id, '0x00000000851caf3cfdb6e899cf5958bfb1ac3413d346d43539627e6be7ec1b4a');
  await fetchLocal(new Request('https://mainnet.vechain.org/blocks/0'));
  assert.equal(sent.length, 0);
  const others = [
    'https://mainnet.vechain.org/blocks/best', 'https://mainnet.vechain.org/blocks/01',
    'https://testnet.vechain.org/blocks/0', '/api/invites',
  ];
  for (const url of others) await fetchLocal(url);
  await fetchLocal('https://mainnet.vechain.org/blocks/0', { method: 'POST' });
  assert.deepEqual(sent, [...others, 'https://mainnet.vechain.org/blocks/0']);
});

test('the wallet package keeps its logos, only smaller', async () => {
  const shrink = createRequire(import.meta.url)('../scripts/shrink-wallet-logo-loader.cjs');
  const original = await readFile(new URL('../node_modules/@vechain/dapp-kit-ui/dist/index.js', import.meta.url), 'utf8');
  const small = shrink.call({ addDependency() {} }, original);
  assert.ok(original.length - small.length > 300_000, 'both oversized logos must be replaced');
  const count = (text) => text.match(/data:image\/png;base64,/g).length;
  assert.equal(count(small), count(original));
  assert.equal(shrink.call({}, 'const untouched = 1;'), 'const untouched = 1;');
});
