import './sybil-v218-returns.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('A post-vote clearance needs finality and a complete funding check', async () => {
  const pipeline = await readFile('src/lib/sybil/v2/pipeline.ts','utf8');
  const gate = await readFile('src/lib/sybil/v2/fundingGate.ts','utf8');
  assert.match(pipeline, /await assessMissionFunding\(/u);
  assert.match(gate, /fundingRequired && completedChecks.includes\('CHAIN_FINALITY'\)/u);
  assert.match(gate, /funding = await checkFinalizedFunding\([\s\S]*?completedChecks.push\('FINALIZED_FUNDING'\)/u);
  assert.match(pipeline, /!fundingRequired \|\| funding !== null\) &&\s*policy.state === 'CLEAR'/u);
});
test('The settled scanner and verdict both exclude earlier payouts', async () => {
  for (const migration of ['20261226020000_sybil_v218_funding_and_returns','20261226020100_sybil_v218_return_scan_cutover']) {
    const sql = await readFile('supabase/migrations/'+migration+'.sql','utf8');
    assert.match(sql,/i.reward_paid_at >= \(select started_at from public.sybil_v218_rollout\)/u);
  }
});
