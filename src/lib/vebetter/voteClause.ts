/** `castVote(uint256,bytes32[],uint256[])` on VeBetterDAO's allocation voting contract. */
const CAST_VOTE = '0x53ed6399';
const APP_ID = /^0x[0-9a-f]{64}$/;
export const MAX_VOTE_APPS = 15;

const word = (value: bigint) => value.toString(16).padStart(64, '0');

export type VoteClause = { to: string; value: string; data: string };

/**
 * One vote that splits the whole voting power evenly over the chosen apps. The
 * remainder of the division, less than 1 wei per app, stays unused.
 */
export function buildVoteClause({ to, roundId, appIds, powerWei }: {
  to: string;
  roundId: number;
  appIds: readonly string[];
  powerWei: string;
}): VoteClause {
  const ids = appIds.map((id) => id.toLowerCase());
  if (ids.length < 1 || ids.length > MAX_VOTE_APPS || new Set(ids).size !== ids.length || !ids.every((id) => APP_ID.test(id))) {
    throw new Error('A vote needs between 1 and 15 different apps.');
  }
  if (!Number.isSafeInteger(roundId) || roundId < 1) throw new Error('Invalid voting round.');
  const share = BigInt(powerWei) / BigInt(ids.length);
  if (share <= 0n) throw new Error('No voting power to share.');

  const count = BigInt(ids.length);
  return {
    to,
    value: '0x0',
    data: CAST_VOTE
      + word(BigInt(roundId))
      + word(96n)
      + word(128n + 32n * count)
      + word(count) + ids.map((id) => id.slice(2)).join('')
      + word(count) + ids.map(() => word(share)).join(''),
  };
}
