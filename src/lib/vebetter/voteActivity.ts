import { ThorClient } from '@vechain/sdk-network';

import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';
import { readCurrentVeBetterRound } from '@/lib/vebetter/currentRound';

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

const passportAbi = [
  view('thresholdPoPScore', [], ['uint256']),
  view('securityMultiplier', ['uint8'], ['uint256']),
  view('roundsForCumulativeScore', [], ['uint256']),
  view('getPassportForEntity', ['address'], ['address']),
  view('getCumulativeScoreWithDecay', ['address', 'uint256'], ['uint256']),
  view('isPerson', ['address'], ['bool', 'string']),
];

/** VeBetterDAO's security level of a basic action. */
const LOW = 1;
const KEEP_MS = 60_000;
const KEEP_WALLETS = 500;

export type VoteActivity = {
  /** Steps filled so far, never more than `required`. */
  done: number;
  required: number;
  /** Only this round and the ones just before it count. */
  rounds: number;
  /** VeBetterDAO's own answer about this wallet, which wins over the steps. */
  met: boolean;
};

const kept = new Map<string, { until: number; value: VoteActivity }>();

function positive(value: unknown, name: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`VeBetterDAO returned an unusable ${name}.`);
  }
  return parsed;
}

/** The score is shown in steps of one basic action. It is a score, not a number of actions. */
export function voteActivitySteps(score: number, threshold: number, basicAction: number) {
  const required = Math.ceil(threshold / basicAction);
  return { required, done: Math.max(0, Math.min(required, Math.floor(score / basicAction))) };
}

/**
 * How close a wallet is to the activity VeBetterDAO asks for before a vote. Everything is read
 * from the chain, because the DAO changes the amount. A failed read throws and is never shown as 0.
 */
export async function readVoteActivity(wallet: string): Promise<VoteActivity> {
  const { network, nodeUrl, veBetterPassportAddress } = getVeBetterNetworkConfig();
  const key = `${network}:${wallet.toLowerCase()}`;
  const now = Date.now();
  const known = kept.get(key);
  if (known && known.until > now) return known.value;

  const passport = ThorClient.at(nodeUrl).contracts.load(veBetterPassportAddress, passportAbi);
  const { read } = passport;
  const [round, threshold, basicAction, rounds, holder, person] = await Promise.all([
    readCurrentVeBetterRound(),
    read.thresholdPoPScore(),
    read.securityMultiplier(LOW),
    read.roundsForCumulativeScore(),
    read.getPassportForEntity(wallet),
    read.isPerson(wallet),
  ]);
  const [score] = await read.getCumulativeScoreWithDecay(String(holder[0]), round.currentRoundId);
  const total = Number(score);
  if (!Number.isFinite(total) || total < 0) throw new Error('VeBetterDAO returned an unusable score.');

  const value: VoteActivity = {
    ...voteActivitySteps(total, positive(threshold[0], 'threshold'), positive(basicAction[0], 'basic action')),
    rounds: positive(rounds[0], 'number of rounds'),
    met: person[0] === true,
  };
  if (kept.size >= KEEP_WALLETS) kept.clear();
  kept.set(key, { until: now + KEEP_MS, value });
  return value;
}
