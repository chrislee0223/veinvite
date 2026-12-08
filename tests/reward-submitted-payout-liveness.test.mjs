import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { submittedPayoutStallCutoff, describeSubmittedPayoutStall } from '../src/lib/rewards/submittedPayoutLiveness.ts';

const row = { roundId: '46', txId: '0x' + '1'.repeat(64), registeredAt: '2026-01-01T00:00:00.000Z' };
test('a submission becomes operationally overdue after 15 minutes, not before', () => {
  assert.equal(submittedPayoutStallCutoff(Date.parse('2026-01-01T00:15:00Z')), row.registeredAt);
  assert.ok(submittedPayoutStallCutoff(Date.parse('2026-01-01T00:14:59Z')) < row.registeredAt);
});
test('stalled canonical transfer preserves exact finality gap without implying PAID', () => {
  const result = describeSubmittedPayoutStall(row, { roundId: row.roundId, txId: row.txId, status: 'WAITING_FINALITY', reason: 'TX_NOT_FINALIZED', finality: { receiptBlock: 120, finalizedBlock: 100 } });
  assert.match(result, /status=WAITING_FINALITY reason=TX_NOT_FINALIZED receiptBlock=120 finalizedBlock=100/);
});
test('locked, missing and unrelated newer payouts do not suppress the oldest unresolved submission', () => {
  for (const status of ['LOCKED','IDLE','PAID']) {
    const result = describeSubmittedPayoutStall(row, { roundId: '47', txId: '0x' + '2'.repeat(64), status, finality: { receiptBlock: 999, finalizedBlock: 999 } });
    assert.match(result, /status=NOT_RECONCILED_THIS_PASS/);
    assert.doesNotMatch(result, /receiptBlock=999/);
  }
  assert.match(describeSubmittedPayoutStall(row, {roundId: row.roundId, txId: row.txId, status: 'WAITING_FINALITY', reason: 'TX_RECEIPT_NOT_FOUND'}), /reason=TX_RECEIPT_NOT_FOUND/);
});
const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
test('scheduled liveness uses the durable journal after the recovery worker, independent of its status', () => {
  const scheduler=source('src/lib/rewards/rewardBoostReserveScheduler.ts');
  const reader=source('src/lib/rewards/submittedPayoutLivenessServer.ts');
  assert.match(scheduler, /await recoverSubmittedRewardPayout\(\)[\s\S]*await readStalledSubmittedPayout\(\)[\s\S]*markCronJobFailed\(SUBMITTED_PAYOUT_RECOVERY_JOB, detail\)/);
  assert.match(reader, /reward_payout_transaction_submissions/);
  assert.match(reader, /reward_rounds!inner/);
  assert.match(reader, /\.eq\('reward_rounds.network', network\)/);
  assert.match(reader, /\.in\('reward_rounds.status', \['CREATED', 'PAYING'\]\)/);
  assert.doesNotMatch(reader, /\.insert\(|\.update\(|\.rpc\(/);
  const recovery=source('src/lib/rewards/submittedPayoutRecovery.ts');
  assert.match(recovery, /canonicalSuccessfulReceipt && !round.broadcast_confirmed_at/);
  assert.match(recovery, /verifyFinalizedRewardTransactionOnChain[\s\S]*finalize_reward_payout_manifest/);
  assert.doesNotMatch(recovery, /sendTransaction|signAndJournalTransaction/);
});
