import { ThorClient } from '@vechain/sdk-network';

import { readCurrentVeBetterRound } from '@/lib/vebetter/currentRound';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';
import { buildVoteClause } from '@/lib/vebetter/voteClause';
import { VEINVITE_APP_ID } from '@/lib/rewards/onchainPool';

const view = <Name extends string, Inputs extends readonly string[], Outputs extends readonly string[]>(
  name: Name,
  inputs: Inputs,
  outputs: Outputs,
) => ({
  name,
  inputs: inputs.map((type) => ({ name: '', type })),
  outputs: outputs.map((type) => ({ name: '', type })),
  stateMutability: 'view',
  type: 'function',
} as const);

const votingAbi = [
  view('roundSnapshot', ['uint256'], ['uint256']),
  view('getTotalVotingPower', ['address', 'uint256'], ['uint256']),
  view('getUserVotingPreferences', ['address'], ['bytes32[]']),
  {
    name: 'getAppsOfRound',
    inputs: [{ name: 'roundId', type: 'uint256' }],
    outputs: [{
      name: '',
      type: 'tuple[]',
      components: [
        { name: 'id', type: 'bytes32' },
        { name: 'teamWalletAddress', type: 'address' },
        { name: 'name', type: 'string' },
        { name: 'metadataURI', type: 'string' },
        { name: 'createdAtTimestamp', type: 'uint256' },
        { name: 'appAvailableForAllocationVoting', type: 'bool' },
      ],
    }],
    stateMutability: 'view',
    type: 'function',
  },
] as const;

const KEEP_MS = 10 * 60_000;

export type BallotApp = { id: string; name: string };
export type Ballot = {
  contract: string;
  roundId: number;
  /** The wallet's whole voting power in this round, as a decimal string. */
  powerWei: string;
  /** Every app of the round. VeInvite first, the others by name. */
  apps: BallotApp[];
  /** Ticked when the screen opens; empty for a wallet that saved its own choice at VeBetterDAO. */
  chosen: string[];
};

let kept: { key: string; until: number; apps: BallotApp[] } | null = null;

/** The order shows no favourite among the other apps. */
export function orderBallotApps(apps: readonly BallotApp[], ownId: string): BallotApp[] {
  const own = ownId.toLowerCase();
  return [...apps].sort((a, b) =>
    Number(b.id.toLowerCase() === own) - Number(a.id.toLowerCase() === own) ||
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/** Every app of the round, kept for a while: the list is fixed when a round starts. */
export async function readRoundApps(roundId: number): Promise<BallotApp[]> {
  const { network, nodeUrl, xAllocationVotingAddress } = getVeBetterNetworkConfig();
  const { read } = ThorClient.at(nodeUrl).contracts.load(xAllocationVotingAddress, votingAbi);
  const key = `${network}:${roundId}`;
  if (!kept || kept.key !== key || kept.until <= Date.now()) {
    const [rows] = await read.getAppsOfRound(BigInt(roundId));
    const apps = (rows as readonly { id: string; name: string }[])
      .map(({ id, name }) => ({ id: String(id).toLowerCase(), name: String(name).trim() }))
      .filter(({ name }) => name);
    if (apps.length < 1) throw new Error('VeBetterDAO returned no apps for the round.');
    kept = { key, until: Date.now() + KEEP_MS, apps: orderBallotApps(apps, VEINVITE_APP_ID) };
  }
  return kept.apps;
}

/**
 * What a wallet can vote on now, or null when VeBetterDAO would refuse its vote. The answer is
 * the contract's own: the vote is run against the current block without being sent, so a wallet
 * that has voted, votes automatically, has delegated or lacks activity never gets a ballot.
 */
export async function readBallot(wallet: string): Promise<Ballot | null> {
  const { nodeUrl, xAllocationVotingAddress: contract } = getVeBetterNetworkConfig();
  const thor = ThorClient.at(nodeUrl);
  const { read } = thor.contracts.load(contract, votingAbi);
  const roundId = (await readCurrentVeBetterRound()).currentRoundId;
  const [snapshot, preferences] = await Promise.all([
    read.roundSnapshot(BigInt(roundId)),
    read.getUserVotingPreferences(wallet as `0x${string}`),
  ]);
  const [power] = await read.getTotalVotingPower(wallet as `0x${string}`, BigInt(String(snapshot[0])));
  const powerWei = BigInt(String(power));
  if (powerWei <= 0n) return null;

  const apps = await readRoundApps(roundId);
  const own = VEINVITE_APP_ID.toLowerCase();
  const hasOwn = apps.some(({ id }) => id === own);

  const [trial] = await thor.transactions.simulateTransaction(
    [buildVoteClause({ to: contract, roundId, appIds: [apps[0].id], powerWei: String(powerWei) })],
    { caller: wallet },
  );
  if (!trial || trial.reverted) return null;

  return {
    contract,
    roundId,
    powerWei: String(powerWei),
    apps,
    chosen: hasOwn && (preferences[0] as readonly string[]).length === 0 ? [own] : [],
  };
}
