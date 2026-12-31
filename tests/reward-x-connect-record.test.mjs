import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function load(path, mocks, globals = {}) {
  const js = ts.transpileModule(readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(js, { exports, Buffer, Date, URL, URLSearchParams, AbortSignal, process, console,
    require(id) {
      if (id === 'server-only') return {};
      if (id === 'node:crypto') return require('node:crypto');
      if (id in mocks) return mocks[id];
      throw new Error(id);
    }, ...globals });
  return exports;
}
const headers = values => ({ get: name => values[name] ?? null });

test('a record holds a rough browser kind and a cleaned reason; a failing record stops nobody', async () => {
  const sent = [];
  const record = load('lib/rewards/rewardXConnectRecord.ts', {
    '@/lib/posthogAnalyticsServer': { capturePostHogEvent: async event => { sent.push(event); throw new Error('down'); } },
  });
  const request = { headers: headers({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' }) };
  await record.recordXConnect(request, 'x_connect_started', 'sent_to_x', 'a b<c>', 'the-random-state');
  await record.recordXConnect(request, 'x_connect_finished', 'connected', 'none', 'the-random-state');
  assert.equal(sent[0].distinctId, sent[1].distinctId);
  assert.doesNotMatch(JSON.stringify(sent), /the-random-state/u);
  assert.equal(sent[0].properties.detail, 'abc');
  assert.equal(sent[0].properties.browser, 'ios_in_app');
  assert.equal(record.xConnectBrowser('Mozilla/5.0 (Linux; Android 14; Pixel; wv) Chrome/120 Mobile Safari/537.36'), 'android_in_app');
  assert.equal(record.xConnectBrowser('Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/120 Mobile Safari/537.36'), 'android_browser');
});

test('a made-up code tells refused keys apart from accepted ones', async () => {
  for (const [status, error, expected] of [
    [400, 'invalid_request', 'ACCEPTED'], [401, 'unauthorized_client', 'REFUSED'],
    [400, 'invalid_client', 'REFUSED'], [503, undefined, 'UNKNOWN'],
  ]) {
    const events = [];
    const check = load('lib/rewards/rewardXConnectKeyCheck.ts', {
      '@/lib/posthogAnalyticsServer': { capturePostHogEvent: async event => { events.push(event); return true; } },
      './rewardXPromotionOAuth': { xOAuthConfig: () => ({ clientId: 'c', callbackUri: 'https://a.example' }), xTokenRequest: () => ({ method: 'POST' }) },
    }, { fetch: async () => ({ status, json: async () => ({ error }) }) });
    assert.equal(await check.checkXConnectKeys(), expected);
    assert.equal(events[0].properties.result, expected);
  }
});

test('a refused start lands in the app for a person and stays JSON for a program', async () => {
  const records = [];
  class NextResponse {
    static json(body, init) { return { body, status: init.status }; }
    static redirect(url) { return { status: 307, url: String(url), headers: new Map() }; }
  }
  const route = load('app/api/rewards/x-promotion/x-connect/start/route.ts', {
    'next/server': { NextResponse },
    '@/lib/rateLimitServer': {}, '@/lib/supabaseServer': {},
    '@/lib/walletAuthServer': { WalletAuthenticationError: class extends Error {} },
    '@/lib/rewards/rewardXConnectLink': { readXBrowserLink: () => null },
    '@/lib/rewards/rewardXConnectRecord': { recordXConnect: async (...args) => { records.push(args.slice(1)); } },
    '@/lib/rewards/rewardXPromotionOAuth': { xOAuthConfig: () => null },
  });
  const nextUrl = new URL('https://veinvite.vercel.app/api/rewards/x-promotion/x-connect/start?inviteCode=ABCDEFG');
  const page = await route.GET({ nextUrl, headers: headers({ accept: 'text/html,*/*' }) });
  assert.equal(page.url, 'https://veinvite.vercel.app/?xConnect=unavailable');
  const program = await route.GET({ nextUrl, headers: headers({ accept: 'application/json' }) });
  assert.equal(program.status, 503);
  assert.deepEqual(records[0], ['x_connect_started', 'refused', 'http_503', null]);
});

const SECRET = 'a-random-long-secret-with-32-characters-and-more';
const oauthModule = () => load('lib/rewards/rewardXPromotionOAuth.ts', {});
const linkModule = () => load('lib/rewards/rewardXConnectLink.ts', { './rewardXPromotionOAuth': oauthModule() });

test('a browser link holds one wallet and reward, ends after 30 minutes and cannot be altered', () => {
  const link = linkModule();
  const wallet = '0x1111111111111111111111111111111111111111';
  const now = Date.now();
  for (const reference of ['ABCDEFG', 'ml:12345678-1234-4321-a123-123456789012']) {
    const token = link.createXBrowserLink({ wallet, reference }, SECRET, now);
    assert.equal(JSON.stringify(link.readXBrowserLink(token, SECRET, now)), JSON.stringify({ wallet, reference }));
    assert.equal(link.readXBrowserLink(token, SECRET, now + 30 * 60_000), null);
    assert.equal(link.readXBrowserLink(token, 'another-secret-with-32-characters-and-more', now), null);
    const [, mac] = token.split('.');
    const other = Buffer.from(JSON.stringify(['0x2222222222222222222222222222222222222222', reference, now + 60_000])).toString('base64url');
    assert.equal(link.readXBrowserLink(`${other}.${mac}`, SECRET, now), null);
  }
  for (const bad of [null, '', 'x', 'a.b', 'a.b.c', 'a'.repeat(700)]) assert.equal(link.readXBrowserLink(bad, SECRET), null);
});

test('the login cookie and the browser link cannot stand in for each other', () => {
  const link = linkModule();
  const oauth = oauthModule();
  const wallet = '0x1111111111111111111111111111111111111111';
  const cookie = oauth.signXConnectState(oauth.createXConnectState(wallet, 'ABCDEFG'), SECRET);
  assert.equal(link.readXBrowserLink(cookie, SECRET), null);
  assert.equal(oauth.readXConnectState(link.createXBrowserLink({ wallet, reference: 'ABCDEFG' }, SECRET), SECRET), null);
});
