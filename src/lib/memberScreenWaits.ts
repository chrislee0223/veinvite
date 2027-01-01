import { fetchWithin } from './fetchWithin.ts';
import type { Ballot } from './vebetter/ballot';

export const MEMBER_READ_TIMEOUT_MS = 10_000;
export const BOUNDARY_REFRESH_MS = 45_000;
export const NORMAL_NOTICE_REFRESH_MS = 300_000;

/** One current read per screen. Cancellation is distinct from a fetch deadline. */
export function createLatestScreenRead() {
  let current: AbortController | null = null;
  function cancel() {
    current?.abort();
    current = null;
  }
  return {
    cancel,
    async run<T>(read: (signal: AbortSignal) => Promise<T>, publish: (value: T) => void,
      failed: (error: unknown) => void = () => {}): Promise<T | undefined> {
      cancel();
      const request = new AbortController();
      current = request;
      try {
        const value = await read(request.signal);
        if (current !== request || request.signal.aborted) return undefined;
        publish(value);
        return value;
      } catch (error) {
        if (current === request && !request.signal.aborted) failed(error);
      } finally {
        if (current === request) current = null;
      }
    },
  };
}

export type BallotAnswer = { kind: 'READY'; ballot: Ballot } | { kind: 'EMPTY' | 'UNAVAILABLE' };

function isBallot(value: unknown): value is Ballot {
  const row = value as Partial<Ballot> | null | undefined;
  return Boolean(row)
    && /^0x[0-9a-fA-F]{40}$/.test(row!.contract ?? '')
    && Number.isInteger(row!.roundId)
    && /^[1-9]\d*$/.test(row!.powerWei ?? '')
    && Array.isArray(row!.apps) && row!.apps.length > 0
    && Array.isArray(row!.chosen);
}

export async function readBallotAnswer(wallet: string, signal: AbortSignal): Promise<BallotAnswer> {
  try {
    const response = await fetchWithin(MEMBER_READ_TIMEOUT_MS,
      `/api/invites/mine/ballot?wallet=${encodeURIComponent(wallet)}`,
      { cache: 'no-store', signal });
    if (response.ok) {
      const data = await response.json() as { ballot?: unknown };
      if (data?.ballot === null) return { kind: 'EMPTY' };
      if (isBallot(data?.ballot)) return { kind: 'READY', ballot: data.ballot };
    }
  } catch { /* Unavailable is not an authoritative empty ballot. */ }
  return { kind: 'UNAVAILABLE' };
}

export function ballotAfterRead(previous: Ballot | null, answer: BallotAnswer): Ballot | null {
  return answer.kind === 'READY' ? answer.ballot : answer.kind === 'EMPTY' ? null : previous;
}

/** A submitted/signing ballot is pinned until its own transaction has finished. */
export function ballotOnScreen(current: Ballot | 'loading' | null, held: Ballot | null) {
  return held ?? current;
}

/** Do not open a wallet transaction from a cached or superseded round. */
export function ballotForSubmission(shown: Ballot, answer: BallotAnswer | undefined, chosen: string[]): Ballot | null {
  if (answer?.kind !== 'READY' || answer.ballot.roundId !== shown.roundId ||
      answer.ballot.contract.toLowerCase() !== shown.contract.toLowerCase() ||
      chosen.some(id => !answer.ballot.apps.some(app => app.id === id))) return null;
  return answer.ballot;
}

export function noticeDeadlineDelay(closes: string | undefined, now: number): number | null {
  const left = Date.parse(closes ?? '') - now;
  return left > 0 ? Math.min(86_400_000, left + 50) : null;
}

export function noticeRefreshInterval(closes: string | undefined, awaitingBoundary: boolean | undefined, now: number) {
  return awaitingBoundary && Date.parse(closes ?? '') <= now ? BOUNDARY_REFRESH_MS : NORMAL_NOTICE_REFRESH_MS;
}

/** Shared by public network discovery, root, branches, search and slot refreshes. */
export async function publicNetworkJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetchWithin(MEMBER_READ_TIMEOUT_MS, url, {
    credentials: 'include', cache: 'no-store', headers: { Accept: 'application/json' }, signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string; code?: string } | null;
    const error = new Error(payload?.error || 'Request failed.') as Error & { code?: string };
    error.code = payload?.code;
    throw error;
  }
  // A timed-out or malformed successful body is a failed read, not empty data.
  return await response.json() as T;
}
