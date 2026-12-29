import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

import { HOME_PREFETCH_SCRIPT, takeEarlyHomeReads } from '../src/lib/homeStartupPrefetch.ts';
import { MAINNET_GENESIS_BLOCK, answerGenesisLocally } from '../src/lib/vechainGenesisFetch.ts';

const WALLET = '0x1111111111111111111111111111111111111111';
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
  assert.deepEqual(calls.map(([url]) => url), [`/api/invites?inviter=${WALLET}`, `/api/referral-links?inviter=${WALLET}`]);
  for (const [, init] of calls) {
    assert.equal(init.method, undefined);
    assert.equal(init.cache, 'no-store');
  }
  const early = takeEarlyHomeReads(WALLET.toUpperCase().replace('0X', '0x'));
  assert.deepEqual(await (await early.invites).json(), { invites: [] });
  assert.equal((await (await early.link).json()).referralLink.key, 'abc');
  assert.equal(takeEarlyHomeReads(WALLET), null);
});

test('nothing is requested for newcomers, other pages or broken storage', () => {
  for (const options of [{ account: null }, { source: 'wallet-connect' }, { path: '/r/abc' }, { account: 'x' }]) {
    assert.equal(open({ ...options, respond: good }).calls.length, 0);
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
