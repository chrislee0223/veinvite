import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

const js = ts.transpileModule(readFileSync(new URL('../src/lib/rewards/rewardXShareSearchTest.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const TOKEN = '12345678-1234-4321-a123-123456789012';
const post = (id, link) => ({ id, entities: { urls: [{ expanded_url: link }] } });
const NOW = Date.parse('2026-12-31T00:00:00Z');

async function run({ posts = [], limited = null, budget = true, now = NOW } = {}) {
  const queries = [], events = [], exports = {};
  vm.runInNewContext(js, { exports, URL, Date, AbortSignal, process: { env: { X_API_BEARER_TOKEN: 'secret-token' } },
    fetch: async url => {
      const query = url.searchParams.get('query'); queries.push(query);
      const part = /url:"([^"]+)"/.exec(query)[1];
      return { ok: true, status: 200, json: async () => ({ data: posts.filter(p => JSON.stringify(p).includes(part)) }) };
    },
    require: name => ({
      'server-only': {},
      '@/lib/posthogAnalyticsServer': { capturePostHogEvent: async e => { events.push(e); return true; } },
      '@/lib/rateLimitServer': { enforceRateLimits: async () => limited },
      './rewardXPromotionApiBudget': { reserveXApiReadBudget: async () => budget },
    })[name] });
  await exports.runXShareSearchTest(now);
  return { queries, events };
}

test('a post is looked up again by its reward token, and only counts are kept', async () => {
  const x = await run({ posts: [post('1', 'https://veinvite.vercel.app/s/abcdefghijklmnop?v=1'), post('2', `https://veinvite.vercel.app/s/abcdefghijklmnop?xp=${TOKEN}`)] });
  assert.equal(x.queries.length, 2);
  assert.match(x.queries[1], new RegExp(TOKEN));
  assert.equal(x.events[0].properties.searched_by, 'token');
  assert.equal(x.events[0].properties.part_found, true);
  assert.doesNotMatch(JSON.stringify(x.events), new RegExp(`${TOKEN}|abcdefghijklmnop|secret`));
});

test('without posts there is one search; without budget, on the same day or after the test there is none', async () => {
  assert.equal((await run()).queries.length, 1);
  assert.equal((await run({ budget: false })).queries.length, 0);
  assert.equal((await run({ limited: { status: 429 } })).queries.length, 0);
  assert.equal((await run({ now: Date.parse('2027-01-08T00:00:00Z') })).queries.length, 0);
});
