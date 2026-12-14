import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) =>
  readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const [home, label, actionRoute, recovery, verifier, legacy, monitoring] =
  await Promise.all([
    read('src/components/HomeClient.tsx'),
    read('src/components/RewardTransferConfirmationLabel.tsx'),
    read('src/app/api/notifications/reward-actions/route.ts'),
    read('src/lib/rewards/submittedPayoutRecovery.ts'),
    read('src/lib/rewards/transactionVerification.ts'),
    read('src/lib/rewards/transactionVerificationLegacy.ts'),
    read('src/lib/rewards/operationsMonitoring.ts'),
  ]);

test('Home shows transfer confirmation separately from final PAID receipt', () => {
  assert.match(home, /TransferStatus/u);
  assert.match(home, /inviteCode=\{invite\.code\}/u);
  assert.match(label, /✓ B3TR/u);
  assert.match(label, /copy\.transferConfirmed/u);
  assert.doesNotMatch(label, /copy\.finalCheck/u);
  assert.match(label, /copy\.claimQueued/u);
  assert.match(label, /broadcastConfirmedAt/u);
  assert.match(label, /TX_ID_PATTERN\.test\(action\.txId\)/u);
  assert.match(label, /const amount = action\?\.claimAmountWei;/u);
  assert.doesNotMatch(label, /action\?\.claimAmountWei \?\? action\?\.reservedAmountWei/u);
  assert.match(actionRoute, /broadcastConfirmedAt &&[\s\S]*submission\?\.tx_id/u);
  assert.doesNotMatch(label, /\/api\/rewards\/claims/u);
  assert.doesNotMatch(label, /method:\s*'POST'/u);
  assert.doesNotMatch(label, /reward_receipts/u);
  assert.doesNotMatch(label, /REWARD_PAID/u);
});

test('confirmation reads are wallet-bound and stop fast polling after two minutes', () => {
  assert.match(label, /wallet\.toLowerCase\(\)/u);
  assert.match(label, /body\.walletAddress\?\.toLowerCase\(\) !== wallet\.toLowerCase\(\)/u);
  assert.match(label, /disposed = true/u);
  assert.match(label, /REWARD_ACTION_PENDING_TRANSFER_POLL_MS/u);
  assert.match(label, /REWARD_ACTION_IDLE_POLL_MS/u);
  assert.match(label, /FAST_CONFIRMATION_WINDOW_MS = 2 \* 60 \* 1000/u);
  assert.match(label, /document\.visibilityState !== 'visible'/u);
  assert.match(label, /AbortSignal\.timeout\(8_000\)/u);
});

test('canonical early confirmation validates the exact event and never finalizes reward money', () => {
  assert.match(recovery, /verifyCanonicalRewardTransactionOnChain/u);
  assert.match(recovery, /verifyFinalizedRewardTransactionOnChain/u);
  assert.match(verifier, /requireFinality: false/u);
  assert.match(legacy, /rewardEvent\.receiver !==[\s\S]*expectedClause\.recipientWallet/u);
  assert.match(legacy, /rewardEvent\.amountWei !==[\s\S]*expectedClause\.amountWei/u);
  assert.match(legacy, /manifest\.totalAmountWei/u);
  assert.match(
    recovery,
    /await markBroadcastConfirmed\(manifestId, txId\)/u,
  );
  assert.match(
    recovery,
    /p_finalized_head_number: verified\.finalizedHeadNumber/u,
  );
  assert.doesNotMatch(label, /finalize_reward_payout_manifest/u);
  assert.doesNotMatch(label, /reward_x_promotion/u);
});

test('monitor only escalates aged canonical finality and still catches missing transfers', () => {
  assert.match(
    monitoring,
    /CONFIRMED_FINALITY_WARNING_MS = 2 \* 60 \* 60 \* 1000/u,
  );
  assert.match(
    monitoring,
    /CONFIRMED_FINALITY_CRITICAL_MS = 3 \* 60 \* 60 \* 1000/u,
  );
  assert.match(
    monitoring,
    /activeRoundCanonical/u,
  );
  assert.match(
    monitoring,
    /SIGNED_TX_WARNING_MS = 10 \* 60 \* 1000/u,
  );
  assert.match(
    monitoring,
    /SIGNED_TX_CRITICAL_MS = 30 \* 60 \* 1000/u,
  );
});


test('optional X split errors cannot hide submitted transfer progress', async () => {
  const [invites, actionRoute, progress] = await Promise.all([
    read('src/app/api/invites/route.ts'),
    read('src/app/api/notifications/reward-actions/route.ts'),
    read('src/lib/i18n/progressClaimCopy.ts'),
  ]);

  // An invalid claim amount remains inaccessible before the actual Claim.
  assert.match(actionRoute, /queue\.status === 'AWAITING_CLAIM'\) return \[\]/u);
  // A submitted immutable transfer must stay visible with its canonical proof.
  assert.match(actionRoute, /claimAmountWei = null;[\s\S]*promotionAmountWei = null;/u);
  assert.match(actionRoute, /broadcastConfirmedAt,[\s\S]*txId,/u);
  assert.match(invites, /queue\?\.status === 'QUEUED' \|\| queue\?\.status === 'ASSIGNED'/u);
  assert.match(invites, /rewardQueueStatus: queue\.status/u);
  assert.match(invites, /rewardReservedAmountWei: reserved/u);
  assert.match(progress, /transferConfirmed: string;/u);
  assert.match(progress, /transferConfirmed: '온체인 송금 확인 · 최종 확정 대기'/u);
  assert.match(progress, /transferConfirmed: 'On-chain transfer confirmed · Finality pending'/u);
});

test('new pending transfers use a bounded two-second confirmation burst only', () => {
  assert.match(label, /IMMEDIATE_CONFIRMATION_WINDOW_MS = 30_000/u);
  assert.match(label, /IMMEDIATE_CONFIRMATION_POLL_MS = 2_000/u);
  assert.match(label, /elapsed < IMMEDIATE_CONFIRMATION_WINDOW_MS[\s\S]*IMMEDIATE_CONFIRMATION_POLL_MS[\s\S]*elapsed < FAST_CONFIRMATION_WINDOW_MS[\s\S]*REWARD_ACTION_PENDING_TRANSFER_POLL_MS[\s\S]*REWARD_ACTION_IDLE_POLL_MS/u);
  assert.match(label, /if \(!transferConfirmed && !terminalAuth\) scheduleNext\(\)/u);
  assert.match(label, /if \(disposed \|\| inFlight\) return/u);
});
