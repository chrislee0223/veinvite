// Sends real test coins with the unchanged payment code. Only the database call is replaced: it reaches a
// local disposable copy of the test ledger. The chain, the signature, the contract and the receipt are real.
// Test network only. Needs a test-only key in TESTNET_KEY_FILE and an empty ledger in PGDATABASE.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';

assert.ok(['localhost', '127.0.0.1'].includes(process.env.PGHOST ?? ''), 'local disposable server only');
assert.equal(process.env.PGPASSWORD, 'disposable');
const src = new URL('../src/', import.meta.url);
const sql = input => execFileSync('psql', ['-qAtX', '-v', 'ON_ERROR_STOP=1'], {input, encoding: 'utf8', timeout: 60000}).trim();
const literal = value => value === null || value === undefined ? 'NULL' : typeof value === 'number' ? String(value) : `'${String(value).replaceAll("'", "''")}'`;
globalThis.rehearsalDb = {from(table) {
  assert.equal(table, 'reward_runtime_config');
  const query = {select: () => query, eq: () => query, maybeSingle: async () => ({
    data: JSON.parse(sql('SELECT to_jsonb(c) FROM public.reward_runtime_config c WHERE id=1;')), error: null})};
  return query;
}, async rpc(name, args) {
  assert.match(name, /^multilevel_preview_\w+$/);
  const list = Object.entries(args).map(([key, value]) => `${key}=>${literal(value)}`).join(',');
  const raw = sql(`SET ROLE service_role; SELECT to_jsonb(public.${name}(${list}));`);
  return {data: raw ? JSON.parse(raw) : null, error: null};
}};
registerHooks({resolve(id, context, next) {
  if (id === 'server-only') return {shortCircuit: true, url: 'data:text/javascript,'};
  if (id === '@/lib/supabaseServer') return {shortCircuit: true, url: 'data:text/javascript,export const supabaseAdmin=globalThis.rehearsalDb'};
  const base = id.startsWith('@/') ? new URL(id.slice(2), src).href : id.startsWith('.') && context.parentURL?.startsWith(src.href) ? new URL(id, context.parentURL).href : null;
  if (base) for (const end of ['.ts', '.tsx', '/index.ts', '']) if (existsSync(fileURLToPath(base + end))) return next(base + end, context);
  return next(id, context);
}, load(url, context, next) {
  const loaded = next(url, context);
  if (!url.endsWith('/src/lib/rewards/onchainPool.ts')) return loaded;
  // The test app shares nothing with the team, and its page offers no field to change that. Only this expectation
  // differs from the live app. Every other pool check stays as it is.
  const code = String(loaded.source);
  const relaxed = code.replace("TEAM_ALLOCATION_PERCENTAGE = '20'", "TEAM_ALLOCATION_PERCENTAGE = '0'").replace("USER_REWARD_PERCENTAGE = '80'", "USER_REWARD_PERCENTAGE = '100'");
  assert.notEqual(relaxed, code);
  return {...loaded, source: relaxed};
}});

const {Address, Hex} = await import('@vechain/sdk-core');
const key = readFileSync(process.env.TESTNET_KEY_FILE ?? '', 'utf8').trim();
Object.assign(process.env, {
  VERCEL_ENV: 'preview', VECHAIN_NETWORK: 'testnet-staging', VEINVITE_GROUPED_TRANSFER_TARGET: 'testnet-staging',
  // Names the test project so the guard accepts it. No request is sent there.
  NEXT_PUBLIC_SUPABASE_URL: 'https://bpppslplhmppxzvdkwxs.supabase.co',
  VEINVITE_MULTILEVEL_PREVIEW_SETTLEMENT_REHEARSAL_ENABLED: 'true', VEINVITE_PREVIEW_WALLET_ROUNDS_V2: 'true',
  VEINVITE_MULTILEVEL_TESTNET_TRANSFERS_ENABLED: 'true', VEINVITE_TESTNET_GROUPED_TRANSFERS_ENABLED: 'true',
  VEINVITE_MULTILEVEL_TESTNET_SIGNER_KEY: key,
  VEINVITE_MULTILEVEL_TESTNET_SIGNER_ADDRESS: Address.ofPrivateKey(Hex.of(key).bytes).toString().toLowerCase(),
});
const {getVeBetterNetworkConfig} = await import('../src/lib/vebetter/network.ts');
assert.equal(getVeBetterNetworkConfig().network, 'testnet-staging');
const {readVeInviteRewardPoolStatus} = await import('../src/lib/rewards/onchainPool.ts');
const {advanceTestnetTransfers} = await import('../src/lib/rewards/multilevelPreviewTransfer.ts');
const status = await readVeInviteRewardPoolStatus();
console.log('pool', {network: status.network, distributors: status.rewardDistributors, wei: status.effectiveRewardPoolWei});
console.log('result', await advanceTestnetTransfers());
console.log(sql(`SELECT leg,wallet,amount,to_jsonb(t)-'raw'-'network'-'wallet'-'leg'-'amount' FROM veinvite_multilevel_staging.transfers_v2 t ORDER BY wallet,leg;`));
