import 'server-only';

import { randomUUID } from 'node:crypto';

import {
  buildPayoutManifest,
  type PayoutManifest,
  type RewardPayoutForManifest,
  type RewardRoundForManifest,
} from '@/lib/rewards/payoutManifest';
import {
  RewardTransactionVerificationError,
  verifyCanonicalRewardTransactionOnChain,
  verifyFinalizedRewardTransactionOnChain,
} from '@/lib/rewards/transactionVerification';
import { safelyMaterializePaidRewardNoticesForRound } from '@/lib/notifications/materializePaidRewardNotices';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';

const RECOVERY_LOCK_SECONDS = 180;
const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/;
const HEX_32_PATTERN = /^0x[0-9a-f]{64}$/;

export type SubmittedPayoutRecoveryStatus =
  | 'IDLE'
  | 'LOCKED'
  | 'WAITING_FINALITY'
  | 'PAID'
  | 'MANUAL_INTERVENTION_REQUIRED';

export type SubmittedPayoutRecoveryResult = {
  status: SubmittedPayoutRecoveryStatus;
  roundId: string | null;
  manifestId: string | null;
  txId: string | null;
  reason?: string;
  finality?: { receiptBlock: number; finalizedBlock: number };
};

function normalizeAddress(value: unknown): string | null {
  const normalized = String(value ?? '').trim().toLowerCase();
  return ADDRESS_PATTERN.test(normalized) ? normalized : null;
}

function positiveId(value: unknown, fieldName: string): string {
  const normalized = String(value ?? '');
  if (!/^\d+$/.test(normalized) || BigInt(normalized) < 1n) {
    throw new Error(`${fieldName} is invalid.`);
  }
  return BigInt(normalized).toString();
}

async function observeCanonicalSuccessfulReceipt({
  txId,
  expectedOperator,
  manifest,
  manifestCreatedAt,
}: {
  txId: string;
  expectedOperator: string;
  manifest: PayoutManifest;
  manifestCreatedAt: string;
}): Promise<boolean> {
  try {
    // Unlike a bare non-reverted transaction receipt, this validates the
    // actual B3TR RewardDistributed event: exact recipient, amount, operator,
    // app and signed calldata for each immutable payout manifest clause.
    // This is not PAID authority: full finality remains mandatory below.
    await verifyCanonicalRewardTransactionOnChain({
      txId,
      manifest,
      operatorWallet: expectedOperator,
      manifestCreatedAt,
    });
    return true;
  } catch (error) {
    // A not-yet-indexed transaction is ordinary retryable work. A reverted,
    // mismatched or malicious payout must never be marked as confirmed.
    if (
      error instanceof RewardTransactionVerificationError &&
      (error.code === 'TX_NOT_FOUND' ||
        error.code === 'TX_RECEIPT_NOT_FOUND')
    ) {
      return false;
    }
    throw error;
  }
}

async function acquireRecoveryLock(
  network: string,
  ownerToken: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc(
    'try_acquire_operator_lock',
    {
      p_lock_name: `automatic_reward_payout:${network}`,
      p_owner_token: ownerToken,
      p_lease_seconds: RECOVERY_LOCK_SECONDS,
    },
  );

  if (error) {
    throw new Error(
      `Submitted payout recovery lock could not be acquired: ${error.message}`,
    );
  }
  return data === true;
}

async function releaseRecoveryLock(
  network: string,
  ownerToken: string,
) {
  const { error } = await supabaseAdmin.rpc(
    'release_operator_lock',
    {
      p_lock_name: `automatic_reward_payout:${network}`,
      p_owner_token: ownerToken,
    },
  );

  if (error) {
    console.error(
      'Submitted payout recovery lock could not be released:',
      error,
    );
  }
}

async function markBroadcastConfirmed(
  manifestId: string,
  txId: string,
) {
  const { error } = await supabaseAdmin.rpc(
    'mark_reward_payout_broadcast_confirmed',
    {
      p_manifest_id: manifestId,
      p_tx_id: txId,
    },
  );

  if (error) {
    throw new Error(
      `Submitted payout broadcast confirmation could not be recorded: ${error.message}`,
    );
  }

  // X participation may open on an independently verified canonical reward
  // broadcast, but no X payout intent can be created until PAID settlement.
  // This optional enrichment must never delay/roll back the reward transfer.
  try {
    const { network } = getVeBetterNetworkConfig();
    const { data: offerSync, error: offerError } = await supabaseAdmin.rpc(
      'sync_reward_x_promotion_opportunities_v1',
      { p_network: network, p_limit: 10 },
    );
    if (offerError) {
      console.warn('Early X reward opportunity sync failed:', offerError.message);
    } else if (Number((offerSync as { failedCount?: number } | null)?.failedCount ?? 0) > 0) {
      console.warn('Early X reward opportunity sync partially deferred');
    }
  } catch (offerError) {
    console.warn('Early X opportunity is deferred to regular maintenance:', offerError);
  }
}

/**
 * Reconciles only an already-submitted payout. It cannot prepare a round,
 * create a manifest, sign a transaction, or broadcast a new transaction.
 *
 * When the exact journaled transaction and a successful receipt are visible in
 * the current canonical chain but the block has not reached VeChain full
 * finality yet, recovery records a durable broadcast confirmation on the reward
 * round. That marker releases only the preparation gate for later claimed
 * batches. The payout remains PENDING and the invitation remains ELIGIBLE until
 * this same immutable transaction passes the full-finality manifest/event
 * verification below and is atomically PAID.
 */
export async function recoverSubmittedRewardPayout():
Promise<SubmittedPayoutRecoveryResult> {
  const { network } = getVeBetterNetworkConfig();
  const configuredDistributor = normalizeAddress(
    process.env.VEINVITE_REWARD_DISTRIBUTOR_ADDRESS,
  );
  const ownerToken = randomUUID();
  const acquired = await acquireRecoveryLock(network, ownerToken);

  if (!acquired) {
    return {
      status: 'LOCKED',
      roundId: null,
      manifestId: null,
      txId: null,
      reason: 'Another reward payout iteration is already running.',
    };
  }

  try {
    // First release the throughput bottleneck: an active submission whose
    // canonical receipt has not yet been recorded as broadcast-confirmed.
    // An older already-confirmed round may still be waiting for full VeChain
    // finality, but it must not starve a newer submitted payout and block every
    // later Claim behind it. Once every active submission is broadcast-confirmed,
    // fall back to oldest-first settlement so finalized history remains ordered.
    const roundColumns =
      'id, network, app_id, status, distributable_wei, eligible_count, created_at, broadcast_confirmed_at';

    const unconfirmedRoundResult = await supabaseAdmin
      .from('reward_rounds')
      .select(roundColumns)
      .eq('network', network)
      .in('status', ['CREATED', 'PAYING'])
      .is('broadcast_confirmed_at', null)
      .order('id', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (unconfirmedRoundResult.error) {
      throw new Error(
        `Unconfirmed submitted payout round could not be loaded: ${unconfirmedRoundResult.error.message}`,
      );
    }

    const fallbackRoundResult = unconfirmedRoundResult.data
      ? null
      : await supabaseAdmin
          .from('reward_rounds')
          .select(roundColumns)
          .eq('network', network)
          .in('status', ['CREATED', 'PAYING'])
          .order('id', { ascending: true })
          .limit(1)
          .maybeSingle();

    if (fallbackRoundResult?.error) {
      throw new Error(
        `Submitted payout round could not be loaded: ${fallbackRoundResult.error.message}`,
      );
    }

    const roundData =
      unconfirmedRoundResult.data ??
      fallbackRoundResult?.data ??
      null;

    if (!roundData) {
      return {
        status: 'IDLE',
        roundId: null,
        manifestId: null,
        txId: null,
      };
    }

    const round = roundData as RewardRoundForManifest & {
      created_at?: string;
      broadcast_confirmed_at?: string | null;
    };
    const roundId = positiveId(round.id, 'reward round id');

    if (String(round.status) !== 'CREATED') {
      return {
        status: 'MANUAL_INTERVENTION_REQUIRED',
        roundId,
        manifestId: null,
        txId: null,
        reason: 'Active reward round is in a legacy/manual paying state.',
      };
    }

    const manifestResult = await supabaseAdmin
      .from('reward_payout_manifests')
      .select(
        'id, manifest_version, x2earn_rewards_pool_address, operator_wallet, manifest_hash, payout_count, total_amount_wei, created_at',
      )
      .eq('round_id', roundId)
      .maybeSingle();

    if (manifestResult.error) {
      throw new Error(
        `Submitted payout manifest could not be loaded: ${manifestResult.error.message}`,
      );
    }
    if (!manifestResult.data) {
      return {
        status: 'IDLE',
        roundId,
        manifestId: null,
        txId: null,
      };
    }

    const manifestRow = manifestResult.data as Record<string, unknown>;
    const manifestId = positiveId(manifestRow.id, 'reward manifest id');
    const manifestOperator = normalizeAddress(manifestRow.operator_wallet);

    if (
      !configuredDistributor ||
      !manifestOperator ||
      configuredDistributor !== manifestOperator
    ) {
      return {
        status: 'MANUAL_INTERVENTION_REQUIRED',
        roundId,
        manifestId,
        txId: null,
        reason: 'Submitted payout manifest operator does not match the configured automatic distributor.',
      };
    }

    const [signedResult, submissionResult, checkpointResult, settlementResult, sourceResult] =
      await Promise.all([
        supabaseAdmin
          .from('reward_payout_signed_transactions')
          .select('tx_id, operator_wallet')
          .eq('manifest_id', manifestId)
          .maybeSingle(),
        supabaseAdmin
          .from('reward_payout_transaction_submissions')
          .select('tx_id, operator_wallet')
          .eq('manifest_id', manifestId)
          .maybeSingle(),
        supabaseAdmin
          .from('reward_payout_manifest_chain_checkpoints')
          .select('block_number')
          .eq('manifest_id', manifestId)
          .maybeSingle(),
        supabaseAdmin
          .from('reward_payout_transaction_settlements')
          .select('tx_id, paid_at')
          .eq('manifest_id', manifestId)
          .maybeSingle(),
        supabaseAdmin.rpc(
          'read_reward_manifest_source',
          { p_round_id: roundId },
        ),
      ]);

    for (const [label, result] of [
      ['signed transaction', signedResult],
      ['submission', submissionResult],
      ['checkpoint', checkpointResult],
      ['settlement', settlementResult],
      ['manifest source', sourceResult],
    ] as const) {
      if (result.error) {
        throw new Error(
          `Submitted payout ${label} could not be loaded: ${result.error.message}`,
        );
      }
    }

    if (settlementResult.data) {
      return {
        status: 'PAID',
        roundId,
        manifestId,
        txId: String(settlementResult.data.tx_id ?? ''),
      };
    }

    if (!submissionResult.data) {
      return {
        status: 'IDLE',
        roundId,
        manifestId,
        txId: null,
      };
    }

    const txId = String(submissionResult.data.tx_id ?? '')
      .trim()
      .toLowerCase();

    if (!HEX_32_PATTERN.test(txId)) {
      throw new Error('Submitted reward transaction id is invalid.');
    }

    if (!signedResult.data || !checkpointResult.data) {
      return {
        status: 'MANUAL_INTERVENTION_REQUIRED',
        roundId,
        manifestId,
        txId,
        reason: 'Submitted payout is missing its signed-transaction journal or immutable chain checkpoint.',
      };
    }

    if (
      String(signedResult.data.tx_id ?? '').toLowerCase() !== txId ||
      normalizeAddress(signedResult.data.operator_wallet) !== configuredDistributor ||
      normalizeAddress(submissionResult.data.operator_wallet) !== configuredDistributor
    ) {
      return {
        status: 'MANUAL_INTERVENTION_REQUIRED',
        roundId,
        manifestId,
        txId,
        reason: 'Submitted payout journal does not match the configured automatic distributor transaction.',
      };
    }

    const exactSource = sourceResult.data as {
      round?: RewardRoundForManifest | null;
      payouts?: RewardPayoutForManifest[];
      manifest?: Record<string, unknown> | null;
    } | null;

    if (
      !exactSource?.round ||
      !Array.isArray(exactSource.payouts) ||
      !exactSource.manifest
    ) {
      throw new Error(
        'Submitted payout manifest source returned malformed data.',
      );
    }

    const exactManifest = exactSource.manifest;

    if (
      positiveId(
        exactManifest.id,
        'exact reward manifest id',
      ) !== manifestId ||
      String(exactManifest.manifest_version ?? '') !==
        String(manifestRow.manifest_version ?? '')
    ) {
      throw new Error(
        'Exact reward manifest source disagrees with the submitted manifest.',
      );
    }

    const manifest = buildPayoutManifest({
      round: {
        ...round,
        ...exactSource.round,
        manifest_version:
          String(exactManifest.manifest_version ?? ''),
      },
      payouts: exactSource.payouts,
      x2EarnRewardsPoolAddress:
        String(manifestRow.x2earn_rewards_pool_address ?? ''),
    });

    if (
      manifest.manifestHash !== String(manifestRow.manifest_hash ?? '') ||
      manifest.totalAmountWei !==
        String(exactManifest.total_amount_wei ?? '') ||
      manifest.payoutCount !==
        Number(exactManifest.payout_count)
    ) {
      throw new Error('Submitted payout manifest drift was detected.');
    }

    let verified;
    try {
      verified = await verifyFinalizedRewardTransactionOnChain({
        txId,
        manifest,
        operatorWallet: configuredDistributor,
        manifestCreatedAt: String(manifestRow.created_at ?? ''),
      });
    } catch (error) {
      if (
        error instanceof RewardTransactionVerificationError &&
        error.code === 'TX_NOT_FINALIZED'
      ) {
        const canonicalSuccessfulReceipt =
          await observeCanonicalSuccessfulReceipt({
            txId,
            expectedOperator: configuredDistributor,
            manifest,
            manifestCreatedAt: String(manifestRow.created_at ?? ''),
          });

        // Verify the canonical receipt on each pass, but the confirmation
        // marker and early X-opportunity sync are not repeated after success.
        if (canonicalSuccessfulReceipt && !round.broadcast_confirmed_at) {
          await markBroadcastConfirmed(manifestId, txId);
        }

        return {
          status: 'WAITING_FINALITY',
          roundId,
          manifestId,
          txId,
          reason: canonicalSuccessfulReceipt ? error.code : 'TX_RECEIPT_NOT_FOUND',
          finality: error.finality,
        };
      }

      if (
        error instanceof RewardTransactionVerificationError &&
        (
          error.code === 'TX_NOT_FOUND' ||
          error.code === 'TX_RECEIPT_NOT_FOUND'
        )
      ) {
        return {
          status: 'WAITING_FINALITY',
          roundId,
          manifestId,
          txId,
          reason: error.code,
        };
      }
      throw error;
    }

    const checkpointBlock = Number(checkpointResult.data.block_number);
    if (
      !Number.isSafeInteger(checkpointBlock) ||
      verified.blockNumber <= checkpointBlock
    ) {
      throw new Error(
        'Submitted payout transaction does not occur strictly after its immutable chain checkpoint.',
      );
    }

    const { error: finalizeError } = await supabaseAdmin.rpc(
      'finalize_reward_payout_manifest',
      {
        p_manifest_id: manifestId,
        p_manifest_hash: manifest.manifestHash,
        p_tx_id: verified.txId,
        p_tx_origin: verified.txOrigin,
        p_block_id: verified.blockId,
        p_block_number: verified.blockNumber,
        p_block_timestamp: verified.blockTimestamp,
        p_finalized_head_id: verified.finalizedHeadId,
        p_finalized_head_number: verified.finalizedHeadNumber,
        p_clause_count: verified.clauseCount,
      },
    );

    if (finalizeError) {
      throw new Error(
        `Submitted payout settlement failed: ${finalizeError.message}`,
      );
    }

    // Generate the existing receipt-verified REWARD_PAID notice at settlement,
    // rather than depending only on a later wallet history-page visit.
    await safelyMaterializePaidRewardNoticesForRound(roundId);

    return {
      status: 'PAID',
      roundId,
      manifestId,
      txId: verified.txId,
    };
  } finally {
    await releaseRecoveryLock(network, ownerToken);
  }
}
