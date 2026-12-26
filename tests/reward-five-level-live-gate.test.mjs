import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {buildLiveSql, LEDGER_FILES, toLive} from '../scripts/build-five-level-live-sql.mjs';

const source = readFileSync(new URL('../src/lib/rewards/multilevelPreviewConfig.ts', import.meta.url), 'utf8')
  .replace("import 'server-only';", '');
const {stripTypeScriptTypes} = await import('node:module');
const gate = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
const live = {VERCEL_ENV: 'production', VEINVITE_FIVE_LEVEL_LIVE_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://upfjvkidaqtnbmmnhupz.supabase.co'};
const preview = {VERCEL_ENV: 'preview', VECHAIN_NETWORK: 'testnet', VEINVITE_MULTILEVEL_PREVIEW_SETTLEMENT_REHEARSAL_ENABLED: 'true',
  VEINVITE_PREVIEW_WALLET_ROUNDS_V2: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://bpppslplhmppxzvdkwxs.supabase.co'};

function inside(env, check) {
  const before = {...process.env};
  for (const key of Object.keys(process.env)) if (/^(VEINVITE_|VECHAIN_|VERCEL_ENV|NEXT_PUBLIC_SUPABASE)/.test(key)) delete process.env[key];
  Object.assign(process.env, env);
  try { check(); } finally { for (const key of Object.keys(env)) delete process.env[key]; Object.assign(process.env, before); }
}

test('the live app stays on the existing rewards until its own switch is on', () => {
  inside({...live, VEINVITE_FIVE_LEVEL_LIVE_ENABLED: undefined}, () => assert.equal(gate.previewClaimNetwork(), null));
  // Every test switch copied into the live app must still change nothing.
  inside({...live, ...preview, VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: live.NEXT_PUBLIC_SUPABASE_URL}, () =>
    assert.equal(gate.previewClaimNetwork(), null));
  inside(live, () => {
    assert.equal(gate.previewClaimNetwork(), 'mainnet');
    assert.equal(gate.groupedClaims(), true);
    assert.equal(gate.rehearsalNetwork(), null, 'test tools are closed in the live app');
    for (const worker of ['POOL', 'SETTLEMENT', 'X']) assert.equal(gate.ledgerWorkerEnabled(worker), false);
  });
  for (const change of [{VERCEL_ENV: 'preview'}, {VERCEL_ENV: 'development'}, {VEINVITE_FIVE_LEVEL_LIVE_ENABLED: '1'},
    {VECHAIN_NETWORK: 'testnet'}, {NEXT_PUBLIC_SUPABASE_URL: preview.NEXT_PUBLIC_SUPABASE_URL}])
    inside({...live, ...change}, () => assert.equal(gate.previewClaimNetwork(), null));
});

test('test and live worker switches never start each other', () => {
  const names = {POOL: ['VEINVITE_FIVE_LEVEL_POOL_ENABLED', 'VEINVITE_PREVIEW_POOL_WATCH_ENABLED'],
    SETTLEMENT: ['VEINVITE_FIVE_LEVEL_SETTLEMENT_ENABLED', 'VEINVITE_PREVIEW_SETTLEMENT_WORKER_ENABLED'],
    X: ['VEINVITE_FIVE_LEVEL_X_ENABLED', 'VEINVITE_PREVIEW_X_WORKER_ENABLED']};
  for (const [worker, [liveName, testName]] of Object.entries(names)) {
    inside({...live, [liveName]: 'true'}, () => assert.equal(gate.ledgerWorkerEnabled(worker), true));
    inside({...live, [testName]: 'true'}, () => assert.equal(gate.ledgerWorkerEnabled(worker), false));
    inside({...preview, [testName]: 'true'}, () => assert.equal(gate.ledgerWorkerEnabled(worker), true));
    inside({...preview, [liveName]: 'true'}, () => assert.equal(gate.ledgerWorkerEnabled(worker), false));
    inside({[liveName]: 'true', [testName]: 'true'}, () => assert.equal(gate.ledgerWorkerEnabled(worker), false));
  }
});

test('live payments never read a test key, and stop with the existing automatic payments', () => {
  const transfer = readFileSync(new URL('../src/lib/rewards/multilevelPreviewTransfer.ts', import.meta.url), 'utf8');
  assert.match(transfer, /network==='mainnet'\?process\.env\.VEINVITE_REWARD_DISTRIBUTOR_ADDRESS/);
  assert.match(transfer, /if\(network!=='mainnet'\) return process\.env\.VEINVITE_MULTILEVEL_TESTNET_SIGNER_KEY;/);
  assert.match(transfer, /VEINVITE_FIVE_LEVEL_TRANSFERS_ENABLED==='true' &&\s+process\.env\.VEINVITE_AUTOMATIC_REWARDS_ENABLED/);
  assert.equal(transfer.match(/VEINVITE_MULTILEVEL_TESTNET_SIGNER_KEY/g).length, 1);
});

test('the live SQL is one transaction, off, and names no test network', () => {
  const sql = buildLiveSql(), code = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, '').replace(/--[^\n]*/g, '');
  assert.equal((code.match(/^\s*BEGIN;/gm) ?? []).length, 1);
  assert.equal((code.match(/^\s*COMMIT;/gm) ?? []).length, 1);
  assert.doesNotMatch(code, /^\s*(ROLLBACK|DROP (TABLE|SCHEMA))\b/m);
  assert.doesNotMatch(sql.replace(/enabled_v2\('testnet'\)/g, ''), /'testnet/);
  assert.doesNotMatch(sql, /veinvite_multilevel_staging\./);
  assert.match(sql, /UPDATE veinvite_five_level\.policy_control SET mode='OFF';[\s\S]*COMMIT;\s*$/);
  assert.doesNotMatch(code, /SELECT veinvite_five_level\.switch_on_v1/);
  assert.equal(new Set(LEDGER_FILES).size, LEDGER_FILES.length);
  assert.equal(toLive("IN ('testnet','testnet-staging')"), "IN ('mainnet')");
});
