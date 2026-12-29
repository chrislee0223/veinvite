import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

import { INVITE_PREFETCH_SCRIPT, takeEarlyInvite } from '../src/lib/invitePagePrefetch.ts';

const KEY = 'AbCdEfGhIjKlMnOp';

function open(pathname, respond = async () => new Response('{"outcome":"available"}')) {
  const calls = [];
  const window = {};
  vm.runInNewContext(INVITE_PREFETCH_SCRIPT, {
    window, Date, AbortController, setTimeout: () => 0, location: { pathname },
    fetch: (url, init) => { calls.push([url, init]); return respond(); },
  });
  globalThis.window = window;
  return calls;
}

test('an invite page asks for its own link early, with one plain GET', async () => {
  for (const [path, url] of [
    [`/r/${KEY}`, `/api/referral-links/${KEY}`],
    ['/i/abcdefg', '/api/invites/ABCDEFG'],
  ]) {
    const calls = open(path);
    assert.deepEqual(calls.map(([u]) => u), [url]);
    assert.equal(calls[0][1].method, undefined);
    assert.equal(calls[0][1].cache, 'no-store');
    assert.equal((await (await takeEarlyInvite(url)).json()).outcome, 'available');
    assert.equal(takeEarlyInvite(url), null, 'used once');
  }
});

test('other pages and malformed links ask for nothing', () => {
  for (const path of ['/', '/network', '/i/ABC', '/i/ABCDEF0', '/r/short', `/r/${KEY}/x`, '/r/%2e%2e%2fadmin%2fxxxxxxx']) {
    assert.equal(open(path).length, 0, path);
  }
});

test('a refused, failed, old or foreign answer is never used', async () => {
  const url = `/api/referral-links/${KEY}`;
  open(`/r/${KEY}`, async () => new Response('{}', { status: 404 }));
  assert.equal(await takeEarlyInvite(url), null);
  open(`/r/${KEY}`, async () => { throw new Error('offline'); });
  assert.equal(await takeEarlyInvite(url), null);
  open(`/r/${KEY}`);
  assert.equal(takeEarlyInvite('/api/referral-links/other'), null);
  open(`/r/${KEY}`);
  globalThis.window.__veinviteEarlyInvite.at -= 31_000;
  assert.equal(takeEarlyInvite(url), null);
});

test('a joined invite read before the login is read again after it', async () => {
  const client = await readFile(new URL('../src/components/InviteeClient.tsx', import.meta.url), 'utf8');
  assert.match(client, /mode === 'read' \? await takeEarlyInvite\(/);
  assert.match(client, /earlyData\?\.invite\?\.status === 'PENDING_ACCEPTANCE' \|\| earlyData\?\.invite\?\.inviteeAddress/);
});
