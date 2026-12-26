import 'server-only';

import { ThorClient } from '@vechain/sdk-network';

import { readMissionAutoResetChainProgress } from '@/lib/rewards/missionAutoResetChainReader';
import { decideReturningCutover } from '@/lib/rewards/returningMissionCutoverPolicy';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { readVeBetterRoundWindow } from '@/lib/vebetter/entryEligibility';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';

/** The database refuses RETURNING entries from the first five-level block. */
export function isReturningEntryClosed(error: {message?: string} | null): boolean {
  return error?.message?.includes('FIVE_LEVEL_RETURNING_ENTRY_CLOSED') === true;
}

/** Null until the cutover SQL is installed and its one row is recorded. */
export async function readFiveLevelFirstBlock(network: string): Promise<number | null> {
  const {data, error} = await supabaseAdmin.rpc('read_five_level_first_block_v1', {p_network: network});
  if (error?.code === 'PGRST202') return null;
  if (error) throw new Error('Five-level boundary unavailable: ' + error.message);
  if (data === null) return null;
  const block = Number(data);
  if (!Number.isSafeInteger(block) || block < 1) throw new Error('Five-level boundary is invalid.');
  return block;
}

/**
 * Runs under the invitation's evidence lease. True means the mission was ended or must wait, so
 * the caller stops. False means the existing rules continue, including settling a late-collected
 * completion made before the boundary.
 */
export async function settleReturningCutover({
  code, network, firstBlock, walletAddress, eligibilityCheckId, activationBlock, currentRoundId,
  originalRoundId, latestAttemptRoundId, firstAutomaticRoundId, allowDappsThroughVoteRound,
}: {
  code: string;
  network: string;
  firstBlock: number;
  walletAddress: string;
  eligibilityCheckId: string | number | null;
  activationBlock: number | null;
  currentRoundId: number;
  originalRoundId: number;
  latestAttemptRoundId: number | null;
  firstAutomaticRoundId: number;
  allowDappsThroughVoteRound: boolean;
}): Promise<boolean> {
  if (eligibilityCheckId === null || activationBlock === null) return false;
  const entry = await supabaseAdmin.from('eligibility_check_events')
    .select('entry_class').eq('id', eligibilityCheckId).maybeSingle();
  if (entry.error || !entry.data) throw new Error('Mission entry class unavailable.');
  if (entry.data.entry_class !== 'RETURNING') return false;

  const finalized = await ThorClient.at(getVeBetterNetworkConfig().nodeUrl)
    .blocks.getBlockCompressed('finalized');
  if (typeof finalized?.number !== 'number') throw new Error('Finalized block unavailable at the cutover.');

  const decision = await decideReturningCutover({
    firstBlock, finalizedBlock: finalized.number, currentRoundId, originalRoundId,
    latestAttemptRoundId, firstAutomaticRoundId, activationBlock,
    readRoundStart: async (roundId) => (await readVeBetterRoundWindow({roundId})).voteStartBlock,
    readProof: (window) => readMissionAutoResetChainProgress({
      walletAddress, expectedNetwork: network, allowDappsThroughVoteRound, ...window,
    }),
  });
  if (decision.action === 'KEEP_CURRENT_RULES') return false;
  if (decision.action === 'WAIT') {
    console.warn('Returning mission cutover waiting:', {inviteCode: code, reason: decision.reason});
    return true;
  }

  const {data, error} = await supabaseAdmin.rpc('close_returning_mission_v1', {
    p_network: network, p_invite_code: code,
    p_finalized_block: decision.finalizedBlock, p_windows: decision.windows,
  });
  if (error) throw new Error('Returning mission close failed: ' + error.message);
  console.info('Returning mission cutover:', {inviteCode: code, result: data});
  return data !== 'COMPLETED_BEFORE_CUTOVER';
}
