/** `castVote(uint256,bytes32[],uint256[])` on VeBetterDAO's allocation voting contract. */
const CAST_VOTE = '0x53ed6399';
/** `setUserVotingPreferences(bytes32[])`: the apps VeBetterDAO votes for in the user's name. */
const SET_PREFERENCES = '0x3b395cbe';
/** `toggleAutoVoting(address)`: turns automatic voting on when it is off, and off when it is on. */
const TOGGLE_AUTO_VOTING = '0x8a829eda';
const ADDRESS = /^0x[0-9a-f]{40}$/;
const APP_ID = /^0x[0-9a-f]{64}$/;
export const MAX_VOTE_APPS = 15;

const word = (value: bigint) => value.toString(16).padStart(64, '0');

export type VoteClause = { to: string; value: string; data: string };

function checkedAppIds(appIds: readonly string[]): string[] {
  const ids = appIds.map((id) => id.toLowerCase());
  if (ids.length < 1 || ids.length > MAX_VOTE_APPS || new Set(ids).size !== ids.length || !ids.every((id) => APP_ID.test(id))) {
    throw new Error('A vote needs between 1 and 15 different apps.');
  }
  return ids;
}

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
  const ids = checkedAppIds(appIds);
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

export function buildPreferencesClause(to: string, appIds: readonly string[]): VoteClause {
  const ids = checkedAppIds(appIds);
  return {
    to,
    value: '0x0',
    data: SET_PREFERENCES + word(32n) + word(BigInt(ids.length)) + ids.map((id) => id.slice(2)).join(''),
  };
}

/** The caller must know the current state: the contract has one switch for on and off. */
export function buildAutoVoteToggleClause(to: string, wallet: string): VoteClause {
  const address = wallet.toLowerCase();
  if (!ADDRESS.test(address)) throw new Error('Invalid wallet for automatic voting.');
  return { to, value: '0x0', data: TOGGLE_AUTO_VOTING + address.slice(2).padStart(64, '0') };
}
