import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyRejection, runSettlement} from '../src/lib/rewards/multilevelSettlementRun.ts';
import {runPreviewCycle} from '../src/lib/rewards/multilevelCycle.ts';
import {qualifyLegacyActiveMembership} from '../src/lib/rewards/multilevelLegacyEligibility.ts';

const item = (n, kind = 'ACTIVITY') => ({wallet: `0x${String(n).repeat(40)}`, kind, attempts: 0, settled: false});
function script(tickets, overrides = {}) {
  const log = [];
  return {log, take: async () => { log.push('take'); return tickets.shift() ?? {phase: 'IDLE'}; },
    review: async () => async () => ({state: 'DONE', fingerprint: 'f'}),
    record: async (_, i, r) => { log.push(`${i.kind} ${r.state} ${r.reason ?? ''}`.trim()); },
    promote: async () => { log.push('promote'); return {phase: 'SEAL', events: 3}; },
    seal: async (round, events) => { log.push(`seal ${round} ${events}`); },
    release: async t => { log.push(`release ${t.phase}`); }, ...overrides};
}

test('reviews every item, promotes once and seals with the promoted count', async () => {
  const work = script([
    {phase: 'REVIEW', round: 9, lease: 'a', stage: 'ACTIVITY', items: [item(1), item(2)]},
    {phase: 'REVIEW', round: 9, lease: 'b', stage: 'EVENTS', items: [item(1, 'ACTIVE')]},
    {phase: 'PROMOTE', round: 9, lease: 'c'}]);
  assert.deepEqual(await runSettlement(work), {phase: 'SEALED', round: 9, checked: 3});
  assert.deepEqual(work.log, ['take', 'ACTIVITY DONE', 'ACTIVITY DONE', 'release REVIEW', 'take', 'ACTIVE DONE',
    'release REVIEW', 'take', 'promote', 'seal 9 3', 'release PROMOTE']);
});

test('a failed read is retried, never treated as no activity', async () => {
  const work = script([{phase: 'REVIEW', round: 9, lease: 'a', items: [item(1), item(2)]}, {phase: 'WAITING', round: 9}],
    {review: async () => async i => { if (i.wallet.endsWith('1')) throw Error('RPC'); return {state: 'DONE'}; }});
  assert.deepEqual(await runSettlement(work), {phase: 'WAITING', checked: 2});
  assert.ok(work.log.includes('ACTIVITY RETRY RPC'));
  assert.ok(!work.log.some(x => x.startsWith('seal')));
});

test('a security change at the last moment goes back to review instead of sealing', async () => {
  const work = script([{phase: 'PROMOTE', round: 9, lease: 'a'}, {phase: 'WAITING', round: 9}],
    {promote: async () => ({phase: 'RECHECK'})});
  assert.equal((await runSettlement(work)).phase, 'WAITING');
  assert.ok(!work.log.some(x => x.startsWith('seal')));
});

test('a lost seal response resumes from the ledger without promoting again', async () => {
  const work = script([{phase: 'SEAL', round: 9, lease: 'a', events: 5}]);
  assert.equal((await runSettlement(work)).phase, 'SEALED');
  assert.ok(work.log.includes('seal 9 5') && !work.log.includes('promote'));
});

test('a failed seal releases the lease and is reported', async () => {
  const work = script([{phase: 'SEAL', round: 9, lease: 'a', events: 5}], {seal: async () => { throw Error('SEAL'); }});
  await assert.rejects(runSettlement(work), /SEAL/);
  assert.equal(work.log.at(-1), 'release SEAL');
});

test('stops at the time limit and continues on the next run', async () => {
  let clock = 0;
  const work = script(Array.from({length: 9}, () => ({phase: 'REVIEW', round: 9, lease: 'a', items: [item(1)]})),
    {now: () => (clock += 40)});
  assert.equal((await runSettlement(work, 100)).phase, 'CONTINUES');
});

test('only proven reasons drop a result; unclear ones wait for a person', () => {
  assert.equal(classifyRejection(['SYBIL_OR_WALLET_RESTRICTED', 'CURRENT_SYBIL_OR_IDENTITY_NOT_CLEAR']).state, 'EXCLUDED');
  assert.equal(classifyRejection(['LEGACY_CURRENT_SYBIL_NOT_CLEAR']).state, 'REVIEW');
  assert.equal(classifyRejection(['CONSENSUS_FINALITY_UNCONFIRMED']).state, 'RETRY');
  assert.equal(classifyRejection(['CONSENSUS_FINALITY_UNCONFIRMED', 'INVITATION_MILESTONES_MISMATCH']).state, 'REVIEW');
  assert.equal(classifyRejection([]).state, 'REVIEW');
});

test('a mission settled by this ledger counts as completed although the earlier policy never paid it', () => {
  const wallet = `0x${'1'.repeat(40)}`;
  const base = {wallet, network: 'testnet', earningRoundId: 140, hasActiveInvalidation: false,
    hasActiveInviteeWalletRestriction: false,
    currentAssessment: {inviteCode: 'ABC2345', network: 'testnet', state: 'CLEAR', revision: 1},
    invitation: {inviteCode: 'ABC2345', network: 'testnet', inviteeWallet: wallet, status: 'COMPLETED',
      rewardStatus: 'PENDING', sybilStatus: 'CLEAR', identityLinkStatus: 'NO_KNOWN_LINK', appsCompleted: 3,
      voteCompleted: true, vot3Converted: true, vot3ConversionTxId: `0x${'a'.repeat(64)}`, activationBlock: 10,
      appsCompletedBlock: 20, voteCompletedBlock: 30, voteRoundId: 139}};
  assert.equal(qualifyLegacyActiveMembership(base).eligible, false);
  assert.equal(qualifyLegacyActiveMembership({...base, settledHere: true}).eligible, true);
  assert.equal(qualifyLegacyActiveMembership({...base, settledHere: true, hasActiveInvalidation: true}).eligible, false);
});

test('settlement alarms separate a decision for a person from a delay', async () => {
  const healthy = {funded: true, opened: true, stalePayments: 0, staleShares: 0, expiredClaims: 0};
  const run = state => runPreviewCycle({round: async () => ({state: 'OPEN'}), facts: async () => 'CURRENT',
    shares: async () => 'IDLE', health: async () => healthy, settlement: async () => state}).then(r => r.alarms);
  assert.deepEqual(await run({phase: 'IDLE'}), []);
  assert.deepEqual(await run({phase: 'OPEN', funded: true, late: false, review: 0}), []);
  assert.deepEqual(await run({phase: 'OPEN', funded: true, late: true, review: 2}), ['SETTLEMENT_REVIEW', 'SETTLEMENT_DELAY']);
  assert.deepEqual(await run({phase: 'OPEN', funded: false, late: true, review: 0}), ['SETTLEMENT_UNFUNDED']);
});
