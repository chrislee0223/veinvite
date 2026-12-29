import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

async function queue(rows) {
  const from = () => {
    let voted, order, update, code, limit = Infinity;
    const api = new Proxy({}, { get: (_, step) => {
      if (step === 'then') return (done, fail) => {
        if (update) {
          Object.assign(rows.find(row => row.invite_code === code), update);
          return Promise.resolve({ error: null }).then(done, fail);
        }
        const data = rows.filter(row => row.voted === voted)
          .sort((a, b) => (a.checked_at ?? '').localeCompare(b.checked_at ?? '') * (order.ascending ? 1 : -1));
        return Promise.resolve({ data: data.slice(0, limit), error: null }).then(done, fail);
      };
      return (...args) => {
        if (step === 'is') voted = true;
        if (step === 'not' && args[0] === 'invitations.vote_completed') voted = false;
        if (step === 'order') order = args[1];
        if (step === 'limit') limit = args[0];
        if (step === 'update') update = args[0];
        if (step === 'eq' && args[0] === 'invite_code') code = args[1];
        return api;
      };
    } });
    return api;
  };
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(await read('../src/lib/sybil/v2/recheckQueue.ts'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module, exports: module.exports,
    require: name => name === '@/lib/supabaseServer' ? { supabaseAdmin: { from } }
      : name === '@/lib/vebetter/network' ? { getVeBetterNetworkConfig: () => ({ network: 'mainnet' }) } : {} });
  return module.exports;
}

test('an unchanged referral goes to the back, so every referral gets its turn', async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ invite_code: 'C' + i, voted: i === 9,
    checked_at: `2026-12-0${(i % 9) + 1}T00:00:00.000Z` }));
  const { loadRecheckQueue, markRechecked } = await queue(rows);
  assert.equal((await loadRecheckQueue(100))[0].invite_code, 'C9');
  const seen = new Set();
  for (let run = 0; run < 4; run += 1) {
    const due = (await loadRecheckQueue(100)).filter(row =>
      Date.now() - Date.parse(row.checked_at) > 60_000).slice(0, 3);
    for (const row of due) { seen.add(row.invite_code); await markRechecked(row.invite_code); }
  }
  assert.equal(seen.size, 10);
});

test('the real check time counts even when the verdict did not change', async () => {
  const { lastCheckedAt } = await queue([]);
  const old = Date.parse('2026-12-01T00:00:00Z');
  assert.equal(lastCheckedAt(old, '2026-12-02T00:00:00Z'), Date.parse('2026-12-02T00:00:00Z'));
  assert.equal(lastCheckedAt(old, null), old);
  assert.equal(Number.isNaN(lastCheckedAt(Number.NaN, null)), true);
});

test('the batch records each attempt, also a failed one', async () => {
  const pipeline = await read('../src/lib/sybil/v2/pipeline.ts');
  const batch = pipeline.slice(pipeline.indexOf('export async function runSybilV2AssessmentBatch'));
  assert.match(batch, /catch \{\s*failedOrPending \+= 1;\s*\}\s*await markRechecked\(/u);
  assert.match(batch, /lastCheckedAt\(vePassportCheckedAt, checkpoint\.checked_at\)/u);
});
