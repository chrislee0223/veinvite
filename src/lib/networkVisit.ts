/** Opening somebody's network from the leaderboard, and the way back to the same place in it. */
export const OPEN_PUBLIC_NETWORK_EVENT = 'veinvite-open-public-network';
export const OPEN_LEADERBOARD_EVENT = 'veinvite-open-leaderboard';

type Place = { view: unknown; scroll: number };

let visit: { wallet: string; place: Place } | null = null;
let returning: Place | null = null;

export function visitNetworkFromLeaderboard(wallet: string, view: unknown): void {
  visit = { wallet: wallet.toLowerCase(), place: { view, scroll: window.scrollY } };
  window.dispatchEvent(new CustomEvent(OPEN_PUBLIC_NETWORK_EVENT, { detail: { wallet: visit.wallet } }));
}

export function visitedFromLeaderboard(wallet: string | null): boolean {
  return Boolean(wallet && visit?.wallet === wallet.toLowerCase());
}

export function endVisit(): void {
  visit = null;
}

export function returnToLeaderboard(): void {
  returning = visit?.place ?? null;
  visit = null;
  window.dispatchEvent(new CustomEvent(OPEN_LEADERBOARD_EVENT));
}

/** Where the leaderboard was left. Null when it is opened from the menu. */
export function leaderboardPlace(): Place | null {
  return returning;
}

export function forgetLeaderboardPlace(): void {
  returning = null;
}
