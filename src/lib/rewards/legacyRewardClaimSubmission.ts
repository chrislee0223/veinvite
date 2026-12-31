'use client';

import { fetchWithin } from '../fetchWithin.ts';
import { notifyRewardClaimSessionInvalid, reconcileRewardClaimState, type RewardClaimReconciliation } from './rewardClaimClient.ts';

// Claim waits for payout kickoff (including bounded retries) after durable acceptance.
export const LEGACY_CLAIM_TIMEOUT_MS = 60_000;

function sameInviteCode(left: string, right: string): boolean {
  return left.trim().toUpperCase() === right.trim().toUpperCase();
}

type ClaimFailureCode = 'network' | 'malformed_response' | 'wallet_auth' | 'server' | 'unknown';
export type LegacyClaimResult =
  | { kind: 'ACCEPTED'; reconciliation?: RewardClaimReconciliation }
  | { kind: 'FAILED'; failureCode: ClaimFailureCode; message: string }
  | { kind: 'CANCELLED' };

/** One POST, then read-only reconciliation if the outcome was ambiguous. */
export async function submitLegacyRewardClaim(
  inviteCode: string,
  failedMessage: string,
  isCurrent: () => boolean,
): Promise<LegacyClaimResult> {
  if (!isCurrent()) return { kind: 'CANCELLED' };
  let failureCode: ClaimFailureCode = 'network';
  let message = failedMessage;
  try {
    const response = await fetchWithin(LEGACY_CLAIM_TIMEOUT_MS, '/api/rewards/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ inviteCode }),
    });
    if (!isCurrent()) return { kind: 'CANCELLED' };
    failureCode = response.status === 401 || response.status === 403
      ? 'wallet_auth' : response.status >= 500 ? 'server' : response.ok ? 'malformed_response' : 'unknown';
    if (failureCode === 'wallet_auth') {
      notifyRewardClaimSessionInvalid();
    }
    const data = await response.json() as {
      claim?: { inviteCode?: string; requestedAt?: string };
      error?: string;
    };
    if (!isCurrent()) return { kind: 'CANCELLED' };
    if (response.ok && typeof data?.claim?.inviteCode === 'string' &&
        sameInviteCode(data.claim.inviteCode, inviteCode) && data.claim.requestedAt) {
      return { kind: 'ACCEPTED' };
    }
    if (!response.ok && typeof data?.error === 'string') message = data.error;
  } catch {
    // An interrupted response is not evidence that the server rejected the claim.
  }
  if (!isCurrent()) return { kind: 'CANCELLED' };
  if (failureCode !== 'wallet_auth') {
    const reconciliation = await reconcileRewardClaimState(inviteCode, isCurrent);
    if (!isCurrent()) return { kind: 'CANCELLED' };
    if (reconciliation.kind === 'ABSENT' ||
        (reconciliation.kind === 'ACTION' && reconciliation.action.status !== 'AWAITING_CLAIM')) {
      return { kind: 'ACCEPTED', reconciliation };
    }
  }
  return { kind: 'FAILED', failureCode, message };
}
