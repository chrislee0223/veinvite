import { ThorClient } from '@vechain/sdk-network';

import { readRoundApps, type BallotApp } from '@/lib/vebetter/ballot';
import { readCurrentVeBetterRound } from '@/lib/vebetter/currentRound';
import { getVeBetterNetworkConfig, type VeBetterNetwork } from '@/lib/vebetter/network';
import { MAX_VOTE_APPS, buildAutoVoteToggleClause, buildPreferencesClause } from '@/lib/vebetter/voteClause';
import { VEINVITE_APP_ID } from '@/lib/rewards/onchainPool';

/** Pays whoever sends the automatic votes, out of the voter's own voting rewards. */
const RELAYER_REWARDS_POOL: Partial<Record<VeBetterNetwork, string>> = {
  mainnet: '0x34b56f892c9e977b9ba2e43ba64c27d368ab3c86',
};

const view = <Name extends string, Input extends string, Output extends string>(
  name: Name, input: Input | null, output: Output,
) => ({
  name,
  inputs: input ? [{ name: '', type: input }] : [],
  outputs: [{ name: '', type: output }],
  stateMutability: 'view',
  type: 'function',
} as const);

const votingAbi = [
  view('isUserAutoVotingEnabled', 'address', 'bool'),
  view('getUserVotingPreferences', 'address', 'bytes32[]'),
];
const poolAbi = [
  view('getRelayerFeePercentage', null, 'uint256'),
  view('getRelayerFeeDenominator', null, 'uint256'),
];

export type AutoVote = {
  contract: string;
  enabled: boolean;
  /** Share of the voting rewards that VeBetterDAO keeps for the service. */
  feePercent: number;
  apps: BallotApp[];
  /** The wallet's saved apps, or VeInvite when it never saved any. */
  chosen: string[];
};

/**
 * VeBetterDAO's own automatic voting for a wallet, or null when the wallet cannot use it now.
 * Turning it on is run against the current block without being sent, so the offer never leads
 * to a refusal in the wallet.
 */
export async function readAutoVote(wallet: string): Promise<AutoVote | null> {
  const { network, nodeUrl, xAllocationVotingAddress: contract } = getVeBetterNetworkConfig();
  const pool = RELAYER_REWARDS_POOL[network];
  if (!pool) return null;
  const thor = ThorClient.at(nodeUrl);
  const voting = thor.contracts.load(contract, votingAbi).read;
  const relayers = thor.contracts.load(pool, poolAbi).read;
  const [on, saved, percentage, denominator, round] = await Promise.all([
    voting.isUserAutoVotingEnabled(wallet),
    voting.getUserVotingPreferences(wallet),
    relayers.getRelayerFeePercentage(),
    relayers.getRelayerFeeDenominator(),
    readCurrentVeBetterRound(),
  ]);
  const enabled = on[0] === true;
  const feePercent = Number(percentage[0]) * 100 / Number(denominator[0]);
  if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
    throw new Error('VeBetterDAO returned an unusable automatic voting fee.');
  }

  const apps = await readRoundApps(round.currentRoundId);
  const listed = (ids: readonly string[]) => ids
    .map((id) => id.toLowerCase())
    .filter((id) => apps.some((app) => app.id === id))
    .slice(0, MAX_VOTE_APPS);
  const own = saved[0] as readonly string[];
  const chosen = listed(own.length > 0 ? own : [VEINVITE_APP_ID]);

  if (!enabled) {
    const trial = await thor.transactions.simulateTransaction([
      buildPreferencesClause(contract, chosen.length > 0 ? chosen : [apps[0].id]),
      buildAutoVoteToggleClause(contract, wallet),
    ], { caller: wallet });
    if (trial.length !== 2 || trial.some(({ reverted }) => reverted)) return null;
  }
  return { contract, enabled, feePercent, apps, chosen };
}
