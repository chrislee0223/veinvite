import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

import { FIRST_LOAD_RECOVERY_SCRIPT, pinLaterDownloads } from '../src/lib/stableAssetUrls.ts';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

function page(urls = []) {
  globalThis.document = {
    getElementsByTagName: (tag) =>
      urls.filter(([name]) => name === tag).map(([, url]) => ({ getAttribute: () => url })),
  };
}

test('files opened later are asked for from the deployment that is open', () => {
  page([['script', '/_next/static/chunks/first.js']]);
  const asked = [];
  const runtime = { p: '/_next/', l: (...args) => asked.push(args), miniCssF: () => 'static/css/a.css' };
  pinLaterDownloads(runtime, 'dpl_old');
  const done = () => {};
  runtime.l('/_next/static/chunks/settings.js', done, 'chunk-1', 1);
  runtime.l('/_next/static/chunks/first.js', done, 'chunk-2', 2);
  runtime.l('/_next/static/chunks/x.js?dpl=dpl_other', done, 'chunk-3', 3);
  assert.deepEqual(asked, [
    ['/_next/static/chunks/settings.js?dpl=dpl_old', done, 'chunk-1', 1],
    ['/_next/static/chunks/first.js', done, 'chunk-2', 2],
    ['/_next/static/chunks/x.js?dpl=dpl_other', done, 'chunk-3', 3],
  ]);
  assert.equal(runtime.miniCssF(1), 'static/css/a.css?dpl=dpl_old');
  page([['link', '/_next/static/css/a.css']]);
  assert.equal(runtime.miniCssF(1), 'static/css/a.css');
});

function firstLoad({ store = {}, brokenStorage = false } = {}) {
  const on = {};
  let reloads = 0;
  vm.runInNewContext(FIRST_LOAD_RECOVERY_SCRIPT, {
    location: { origin: 'https://app', reload: () => { reloads += 1; } },
    sessionStorage: {
      getItem: (key) => { if (brokenStorage) throw new Error('blocked'); return store[key] ?? null; },
      setItem: (key, value) => { store[key] = value; },
    },
    addEventListener: (name, fn) => { on[name] = fn; },
    removeEventListener: (name) => { delete on[name]; },
  });
  return { on, reloads: () => reloads };
}
const script = (src) => ({ target: { tagName: 'SCRIPT', src } });
const ours = script('https://app/_next/static/chunks/a.js');

test('a file missing during the first load reopens the page once, never in a loop', () => {
  const store = {};
  const first = firstLoad({ store });
  first.on.error(ours);
  assert.equal(first.reloads(), 1);
  assert.equal(first.on.error, undefined);
  const second = firstLoad({ store });
  second.on.error(ours);
  assert.equal(second.reloads(), 0);
});

test('it never reloads after the first load, for other errors, or without storage', () => {
  const page1 = firstLoad();
  page1.on.error(script('https://elsewhere/_next/static/a.js'));
  page1.on.error({ target: { tagName: 'IMG', src: 'https://app/_next/static/a.png' } });
  page1.on.error({ target: {} });
  assert.equal(page1.reloads(), 0);
  page1.on.load();
  assert.equal(page1.on.error, undefined);
  const page2 = firstLoad({ brokenStorage: true });
  page2.on.error(ours);
  assert.equal(page2.reloads(), 0);
});

test('the id is hidden from Next, kept for later downloads, and the page stays uncached', async () => {
  const saved = { ...process.env };
  try {
    process.env.NEXT_DEPLOYMENT_ID = 'dpl_test';
    const { default: config } = await import('../next.config.mjs');
    // Vercel's build adapter fills in the id when this is null or undefined.
    assert.equal(config.deploymentId, '');
    delete process.env.NEXT_PUBLIC_ASSET_DEPLOYMENT_ID;
    process.env.VERCEL_SKEW_PROTECTION_ENABLED = '1';
    process.env.VERCEL_DEPLOYMENT_ID = 'dpl_vercel';
    const { default: onVercel } = await import('../next.config.mjs?vercel');
    assert.equal(onVercel.env.NEXT_PUBLIC_ASSET_DEPLOYMENT_ID, 'dpl_vercel');
    assert.equal(process.env.NEXT_DEPLOYMENT_ID, undefined);
    assert.equal(config.env.NEXT_PUBLIC_ASSET_DEPLOYMENT_ID, 'dpl_test');
    const root = (await config.headers()).find((rule) => rule.source === '/');
    assert.match(root.headers.find((h) => h.key === 'Cache-Control').value, /no-store/);
  } finally {
    process.env = saved;
  }
  assert.match(await read('src/instrumentation-client.ts'), /^pinLaterDownloadsToThisDeployment\(\);$/m);
  assert.match(await read('src/app/layout.tsx'), /FIRST_LOAD_RECOVERY_SCRIPT/);
});
