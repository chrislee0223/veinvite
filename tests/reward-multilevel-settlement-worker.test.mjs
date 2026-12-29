// The whole settlement worker on every network it serves, with no provider, signer or database.
import {registerHooks} from 'node:module';
import {test, after} from 'node:test';
import assert from 'node:assert/strict';

const services = {
  'server-only': '',
  '@/lib/supabaseServer': 'export const supabaseAdmin={rpc:(...a)=>globalThis.settle.db.rpc(...a),from:t=>globalThis.settle.db.from(t)}',
  '@/lib/vebetter/entryEligibility': 'export const readVeBetterRoundWindow=async x=>globalThis.settle.window(x?.roundId)',
  './multilevelChainEvidenceReader': 'export const readMultilevelChainEvidence=async x=>globalThis.settle.chain(x);export const readFinalizedThroughBlock=async()=>globalThis.settle.final??500',
};
const hooks = registerHooks({resolve(id, ctx, next) {
  if (Object.hasOwn(services, id)) return {shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(services[id])};
  if (ctx.parentURL?.includes('/src/lib/rewards/')) {
    if (id.startsWith('@/')) return next(new URL('../src/' + id.slice(2) + '.ts', import.meta.url).href, ctx);
    if (id.startsWith('./') && !id.endsWith('.ts')) return next(id + '.ts', ctx);
  }
  return next(id, ctx);
}});
const original = {...process.env};
const settings = {
  mainnet: {VERCEL_ENV: 'production', VECHAIN_NETWORK: 'mainnet', VEINVITE_FIVE_LEVEL_LIVE_ENABLED: 'true',
    VEINVITE_FIVE_LEVEL_SETTLEMENT_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://upfjvkidaqtnbmmnhupz.supabase.co'},
  testnet: {VERCEL_ENV: 'preview', VECHAIN_NETWORK: 'testnet', VEINVITE_PREVIEW_WALLET_ROUNDS_V2: 'true',
    VEINVITE_MULTILEVEL_PREVIEW_SETTLEMENT_REHEARSAL_ENABLED: 'true', VEINVITE_PREVIEW_SETTLEMENT_WORKER_ENABLED: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'https://bpppslplhmppxzvdkwxs.supabase.co'},
};
const keys = new Set(Object.values(settings).flatMap(Object.keys));
const use = network => { for (const key of keys) delete process.env[key]; Object.assign(process.env, settings[network]); };
after(() => {
  hooks.deregister(); delete globalThis.settle;
  for (const key of keys) if (key in original) process.env[key] = original[key]; else delete process.env[key];
});

const wallet = n => '0x' + n.toString(16).padStart(40, '0');
const hash = n => '0x' + n.toString(16).padStart(64, '0');
const joined = wallet(1), member = wallet(2), above = wallet(3);
const started = '2026-12-28T08:00:00.123456+00:00';
// Rounds of 100 blocks: 131 is blocks 200 to 299, 132 is 300 to 399.
const span = round => ({roundId: round, startBlock: (round - 129) * 100, endBlock: (round - 129) * 100 + 99});

function scan(network, {wallet: who, kind, earningRoundId, activationBlock}) {
  const onboarding = kind === 'ONBOARDING', dapp = span(onboarding ? earningRoundId - 1 : earningRoundId), vote = span(earningRoundId);
  const apps = [1, 2, 3].slice(0, onboarding ? 3 : 1);
  return {
    authority: 'READ_ONLY_CHAIN_OBSERVATION', network, wallet: who, kind, earningRoundId, dappRoundId: dapp.roundId, activationBlock,
    dappWindow: dapp, voteWindow: vote, maturityDepthBlocks: 24, verifiedThroughBlock: 600,
    finalizedThroughBlock: 500, finalizedBlockId: hash(9),
    rewardedDapps: apps.map(n => ({appId: hash(100 + n), txId: hash(200 + n), blockNumber: dapp.startBlock + 20 + n,
      roundId: dapp.roundId, rewardWei: '10', txIndex: 1, clauseIndex: n})),
    conversion: onboarding ? {txId: hash(300), blockNumber: dapp.startBlock + 60, txIndex: 1, clauseIndex: 1, amountWei: '10'} : null,
    votes: [{votedAppId: hash(104), txId: hash(301), blockNumber: vote.startBlock + 50, roundId: earningRoundId, txIndex: 1, clauseIndex: 0}],
    verdict: {eligible: true, countedAppIds: apps.map(n => hash(100 + n)), eligibleVoteTxId: hash(301)},
  };
}

function prepare(network) {
  use(network);
  const row = (invite_code, invitee_wallet, inviter_wallet, vote_round_id, reward_status, block) => ({
    invite_code, activation_network: network, invitee_wallet, inviter_wallet, activated_at: started, status: 'COMPLETED',
    reward_status, sybil_status: 'CLEAR', identity_link_status: 'NO_KNOWN_LINK', apps_completed: 3, vote_completed: true,
    vot3_converted: true, vot3_conversion_tx_id: hash(300), activation_block: block, apps_completed_block: block + 10,
    vote_completed_block: block + 100, vote_round_id,
  });
  const invitations = [row('ABC2345', joined, member, 132, 'PENDING', 210), row('DEF2345', member, above, 120, 'PAID', 20)];
  const saved = [], sealed = [];
  const queue = ['ACTIVITY', 'EVENTS', 'PROMOTE'];
  const answers = {
    multilevel_preview_settle_status_v2: () => ({phase: 'OPEN', round: 132}),
    multilevel_preview_settle_take_v2: () => {
      const stage = queue.shift();
      const ticket = {round: 132, lease: 'lease', firstRound: 131, firstBlock: 200, activated: '2026-12-28T07:36:00+00:00'};
      if (!stage) return {phase: 'IDLE'};
      if (stage === 'PROMOTE') return {...ticket, phase: 'PROMOTE'};
      const item = (who, kind, extra) => ({wallet: who, kind, attempts: 0, settled: false, ...extra});
      return {...ticket, phase: 'REVIEW', stage, items: stage === 'ACTIVITY' ? [item(member, 'ACTIVITY')]
        : [item(joined, 'ONBOARDING', {status: 'COMPLETED', block: 210, originalBlock: 210}), item(member, 'ACTIVE')]};
    },
    multilevel_preview_settle_graph_v2: () => ({active: [member], edges: [
      {edgeId: 'a', network, childWallet: joined, sponsorWallet: member, effectiveBlock: 210},
      {edgeId: 'b', network, childWallet: member, sponsorWallet: above, effectiveBlock: 20}]}),
    multilevel_preview_mission_history_v1: () => ({originalBlock: 210, originalStart: started, hasPriorSuccess: false, retryBlock: null}),
    multilevel_preview_settle_result_v2: args => { saved.push(args); return null; },
    multilevel_preview_settle_promote_v2: () => ({phase: 'SEAL', events: 2}),
    multilevel_preview_settle_release_v2: () => null,
  };
  globalThis.settle = {
    window: (round = 133) => ({network, roundId: round, status: 'COMPLETED', voteStartBlock: span(round).startBlock, voteEndBlock: span(round).endBlock}),
    chain: input => scan(network, input),
    db: {
      rpc: async (name, args) => {
        // Stop at the seal: the ledger's own rehearsal covers what happens after it.
        if (name === 'multilevel_preview_round_input_v1') { sealed.push(args); return {data: null, error: {code: 'STOP'}}; }
        if (!answers[name]) throw new Error('Unexpected RPC ' + name);
        assert.equal(args.p_network, network, name);
        return {data: answers[name](args), error: null};
      },
      from(table) {
        const wanted = {};
        const rows = () => table === 'invitations'
          ? invitations.filter(row => Object.entries(wanted).every(([key, value]) => row[key] === value))
          : table === 'sybil_v2_referral_assessments'
            ? [{invite_code: wanted.invite_code, network: wanted.network, state: 'CLEAR', revision: 2}] : [];
        const query = {
          select: () => query, order: () => query, limit: () => query,
          eq: (key, value) => { wanted[key] = value; return query; },
          maybeSingle: async () => ({data: rows()[0] ?? null, error: null}),
          then: (ok, fail) => Promise.resolve({data: rows(), count: rows().length, error: null}).then(ok, fail),
        };
        return query;
      },
    },
  };
  return {saved, sealed, queue, invitations};
}

const setup = prepare('mainnet');
const {advanceSettlement, settlementStatus} = await import('../src/lib/rewards/multilevelSettlementWorker.ts');

for (const network of ['mainnet', 'testnet']) {
  test(`${network}: a finished round is reviewed from the first item to the seal request`, async () => {
    const {saved, sealed, queue} = network === 'mainnet' ? setup : prepare(network);
    await assert.rejects(advanceSettlement(), /MULTILEVEL_INCOMPLETE_REVIEW_SNAPSHOT/);
    assert.deepEqual(saved.map(x => [x.p_kind, x.p_state, x.p_reason]).sort(),
      [['ACTIVE', 'DONE', null], ['ACTIVITY', 'DONE', null], ['ONBOARDING', 'DONE', null]]);
    const onboarding = saved.find(x => x.p_kind === 'ONBOARDING');
    assert.equal(onboarding.p_packet.review.lineage.ancestors[0].wallet, member);
    assert.deepEqual(sealed, [{p_network: network, p_round_id: 132}]);
    assert.equal(queue.length, 0);
  });
}

test('a third dApp after the vote counts, also for a restarted mission', async () => {
  const late = input => {
    const found = scan('mainnet', input);
    if (input.kind === 'ONBOARDING') Object.assign(found.rewardedDapps[2], {blockNumber: 360, roundId: 132});
    return found;
  };
  for (const [original, start] of [[210, started], [110, '2026-12-21T08:00:00+00:00']]) {
    const {saved, invitations} = prepare('mainnet');
    // The first start was in round 130; the ledger lists the restart at block 210.
    Object.assign(invitations[0], {activation_block: original, activated_at: start, apps_completed_block: 360, vote_completed_block: 350});
    globalThis.settle.chain = late;
    const rpc = globalThis.settle.db.rpc;
    globalThis.settle.db.rpc = async (name, args) => {
      const answer = await rpc(name, args);
      if (name === 'multilevel_preview_mission_history_v1') Object.assign(answer.data, {originalBlock: original, originalStart: start});
      if (name === 'multilevel_preview_settle_graph_v2') answer.data.edges[0].effectiveBlock = original;
      for (const item of answer.data?.items ?? []) if (item.kind === 'ONBOARDING') item.originalBlock = original;
      return answer;
    };
    await assert.rejects(advanceSettlement(), /MULTILEVEL_INCOMPLETE_REVIEW_SNAPSHOT/);
    const result = saved.find(x => x.p_kind === 'ONBOARDING');
    assert.deepEqual([result.p_state, result.p_reason], ['DONE', null]);
    assert.equal(result.p_packet.review.lineage.eventBlock, 360);
  }
});

test('a voter whose invitation is under review keeps the round open and alerts a person', async () => {
  const {saved, sealed, queue, invitations} = prepare('mainnet');
  const held = {...invitations[0], invite_code: 'GHJ2345', invitee_wallet: wallet(4), status: 'UNDER_REVIEW', sybil_status: 'REVIEW'};
  invitations.push(held);
  assert.deepEqual(await advanceSettlement(), {phase: 'WAITING', checked: 0});
  assert.equal((await settlementStatus()).review, 1);
  assert.deepEqual([saved.length, sealed.length, queue.length], [0, 0, 3]);
  // A review of another round does not wait here.
  held.vote_round_id = 133;
  assert.equal((await settlementStatus()).review, 0);
  await assert.rejects(advanceSettlement(), /MULTILEVEL_INCOMPLETE_REVIEW_SNAPSHOT/);
  assert.equal(sealed.length, 1);
});

test('a round waits, without a failed try, until its last block is final', async () => {
  const {saved, sealed, queue} = prepare('mainnet');
  const {voteEndBlock} = (await globalThis.settle.window?.(132)) ?? {voteEndBlock: 500};
  globalThis.settle.final = voteEndBlock - 1;
  assert.deepEqual(await advanceSettlement(), {phase: 'WAITING', checked: 0});
  assert.deepEqual([saved.length, sealed.length, queue.length], [0, 0, 3]);
  globalThis.settle.final = voteEndBlock;
  await assert.rejects(advanceSettlement(), /MULTILEVEL_INCOMPLETE_REVIEW_SNAPSHOT/);
  assert.equal(sealed.length, 1);
});

test('the worker stays closed without its switch and never reads a record of another network', async () => {
  prepare('mainnet');
  process.env.VEINVITE_FIVE_LEVEL_SETTLEMENT_ENABLED = 'false';
  assert.deepEqual(await advanceSettlement(), {phase: 'DISABLED'});
  const {reviewActiveMember} = await import('../src/lib/rewards/multilevelPreviewReviewBridge.ts');
  await assert.rejects(reviewActiveMember({
    chain: scan('testnet', {wallet: member, kind: 'ACTIVE', earningRoundId: 132}),
    graph: {edges: [], active: new Set()}, launch: {firstRound: 131, firstBlock: 200, activatedAtMs: 1}, settledHere: false,
  }), /PREVIEW_ONLY/);
});
