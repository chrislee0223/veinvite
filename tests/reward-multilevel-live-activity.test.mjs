// The live lookup with no network, chain or database.
import {registerHooks} from 'node:module';
import {test, after} from 'node:test';
import assert from 'node:assert/strict';

const services = {
  'server-only': '',
  '@/lib/supabaseServer': 'export const supabaseAdmin=globalThis.live.db',
  '@/lib/vebetter/entryEligibility': 'export const readVeBetterRoundWindow=async()=>globalThis.live.window',
  '@/lib/vebetter/network': 'export const getVeBetterNetworkConfig=()=>({nodeUrl:"x",xAllocationVotingAddress:"vote",x2EarnRewardsPoolAddress:"pool"})',
  './multilevelPreviewDemand': 'export const previewV2Network=()=>globalThis.live.network',
  './onchainPool': `export const VEINVITE_APP_ID="0x${'f'.repeat(64)}"`,
  '@vechain/sdk-network': 'export const ThorClient={at:()=>({logs:{filterRawEventLogs:async q=>globalThis.live.logs(q)}})}',
};
const hooks = registerHooks({resolve(id, ctx, next) {
  if (Object.hasOwn(services, id)) return {shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(services[id])};
  if (id.startsWith('./') && !id.endsWith('.ts') && ctx.parentURL?.includes('/lib/rewards/')) return next(id + '.ts', ctx);
  return next(id, ctx);
}});
const saved = [], queries = [];
const wallet = n => '0x' + String(n).padStart(40, '0');
const topic = value => '0x' + value.replace(/^0x/, '').padStart(64, '0');
const word = n => BigInt(n).toString(16).padStart(64, '0');
const tx = '0x' + '1'.repeat(64);
let due, votes, rewards;
globalThis.live = {
  network: 'testnet',
  window: {network: 'testnet', status: 'ACTIVE', voteStartBlock: 100, voteEndBlock: 900, bestBlock: 500},
  db: {rpc: async (name, args) => {
    if (name === 'multilevel_preview_live_due_v2') return {data: due};
    saved.push(args);
    return {data: null};
  }},
  logs: async q => {
    queries.push(q);
    if (q.criteriaSet.length > 10) throw new Error('number of criteria cannot be greater than: 10');
    const wanted = q.criteriaSet.map(c => q.criteriaSet[0].address === 'vote' ? c.topic1 : c.topic2);
    return q.criteriaSet[0].address === 'vote'
      ? votes.filter(v => wanted.includes(topic(v))).map(v => ({meta: {txID: tx, blockNumber: 300},
        topics: [q.criteriaSet[0].topic0, topic(v), topic(BigInt(due.round).toString(16))],
        data: '0x' + word(64) + word(128) + word(1) + 'a'.repeat(64) + word(1) + word(5)}))
      : rewards.filter(r => wanted.includes(topic(r.wallet))).map(r => ({meta: {txID: tx, blockNumber: 300},
        topics: [q.criteriaSet[0].topic0, '0x' + r.app.repeat(64), topic(r.wallet)], data: '0x' + word(7)}));
  },
};
const {advanceLiveActivity} = await import('../src/lib/rewards/multilevelLiveActivity.ts');
after(() => hooks.deregister());

test('a member is active only with a vote and a reward from another app', async () => {
  due = {round: 130, firstBlock: 200, wallets: [1, 2, 3, 4].map(wallet)};
  votes = [wallet(1), wallet(2), wallet(3)];
  rewards = [{wallet: wallet(1), app: 'a'}, {wallet: wallet(2), app: 'f'}, {wallet: wallet(4), app: 'a'}];
  assert.equal(await advanceLiveActivity(), 'CHECKED');
  assert.deepEqual(saved.pop(), {p_network: 'testnet', p_round: 130, p_checked: due.wallets, p_active: [wallet(1)]});
  // From the first five-level block to the newest one, and no reward lookup without a vote.
  assert.deepEqual(queries[0].range, {unit: 'block', from: 200, to: 500});
  assert.equal(queries.length, 4);
});

test('many members share vote queries and nothing is stored after a failed read', async () => {
  queries.length = saved.length = 0;
  due = {round: 130, firstBlock: 1, wallets: Array.from({length: 45}, (_, i) => wallet(i + 1))};
  votes = []; rewards = [];
  await advanceLiveActivity();
  assert.deepEqual(queries.map(q => q.criteriaSet.length), [10, 10, 10, 10, 5]);
  saved.length = 0;
  const logs = globalThis.live.logs;
  globalThis.live.logs = async () => { throw new Error('node down'); };
  await assert.rejects(advanceLiveActivity());
  globalThis.live.logs = logs;
  assert.equal(saved.length, 0);
});

test('it stays off without the ledger, before the round and on another network', async () => {
  queries.length = 0;
  globalThis.live.network = null;
  assert.equal(await advanceLiveActivity(), 'DISABLED');
  globalThis.live.network = 'testnet-staging';
  await assert.rejects(advanceLiveActivity(), /ROUND_NETWORK_MISMATCH/);
  globalThis.live.network = 'testnet';
  due = null;
  assert.equal(await advanceLiveActivity(), 'CURRENT');
  assert.equal(queries.length, 0);
});
