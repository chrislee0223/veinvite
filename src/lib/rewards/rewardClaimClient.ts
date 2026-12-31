'use client';

import {
  isRewardActionQueueStatus,
  type RewardActionItem,
  type RewardActionResponse,
} from '../notifications/rewardAction.ts';
import { fetchWithin } from '../fetchWithin.ts';
import type { RewardReceipt } from '@/lib/rewards/rewardReceipt';

export const REWARD_CLAIM_UPDATED_EVENT = 'veinvite-reward-claim-updated';
export const WALLET_SESSION_INVALID_EVENT = 'veinvite-wallet-session-invalid';

const REWARD_CLAIM_SYNC_CHANNEL = 'veinvite-reward-claim-sync-v1';
const INVITE_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{7}$/;
const DEFAULT_RECONCILE_ATTEMPTS = 3;
const DEFAULT_RECONCILE_DELAY_MS = 450;
// Claim waits for payout kickoff (including bounded retries) after durable acceptance.
export const LEGACY_CLAIM_TIMEOUT_MS = 60_000;
export const REWARD_ACTION_READ_TIMEOUT_MS = 10_000;

export type RewardClaimReconciliation =
  | {
      kind: 'ACTION';
      action: RewardActionItem;
    }
  | {
      kind: 'ABSENT';
      receipt: RewardReceipt;
    }
  | {
      kind: 'AUTH_ERROR';
    }
  | {
      kind: 'UNKNOWN';
    };

export type RewardClaimSignal = {
  inviteCode: string | null;
  sentAt: number;
};

export type RewardClaimSignalSource = 'local' | 'broadcast';

type ReceiptResponse = {
  receipts?: RewardReceipt[];
};

function normalizeInviteCode(value: unknown): string | null {
  const normalized = String(value ?? '')
    .trim()
    .toUpperCase();

  return INVITE_CODE_PATTERN.test(normalized)
    ? normalized
    : null;
}

function sameInviteCode(left: string, right: string): boolean {
  return left.trim().toUpperCase() === right.trim().toUpperCase();
}

function parseRewardClaimSignal(value: unknown): RewardClaimSignal | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const raw = value as {
    inviteCode?: unknown;
    sentAt?: unknown;
  };
  const inviteCode =
    raw.inviteCode == null
      ? null
      : normalizeInviteCode(raw.inviteCode);

  if (raw.inviteCode != null && !inviteCode) {
    return null;
  }

  return {
    inviteCode,
    sentAt:
      typeof raw.sentAt === 'number' && Number.isFinite(raw.sentAt)
        ? raw.sentAt
        : Date.now(),
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function notifyRewardClaimSessionInvalid(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(WALLET_SESSION_INVALID_EVENT));
}

async function reconcileMissingAction(
  inviteCode: string,
  isCurrent: () => boolean,
): Promise<RewardClaimReconciliation> {
  try {
    const response = await fetchWithin(REWARD_ACTION_READ_TIMEOUT_MS,
      `/api/rewards/receipts?inviteCode=${encodeURIComponent(inviteCode)}`,
      { cache: 'no-store' },
    );

    if (!isCurrent()) return { kind: 'UNKNOWN' };
    if (response.status === 401 || response.status === 403) {
      notifyRewardClaimSessionInvalid();
      return { kind: 'AUTH_ERROR' };
    }

    if (!response.ok) {
      return { kind: 'UNKNOWN' };
    }

    let body: ReceiptResponse;
    try {
      body = (await response.json()) as ReceiptResponse;
    } catch {
      return { kind: 'UNKNOWN' };
    }

    if (!isCurrent()) return { kind: 'UNKNOWN' };
    const receipts = Array.isArray(body.receipts) ? body.receipts : [];
    const paid = receipts[0];
    if (
      !paid ||
      typeof paid.inviteCode !== 'string' ||
      !sameInviteCode(paid.inviteCode, inviteCode)
    ) {
      return { kind: 'UNKNOWN' };
    }

    // ABSENT is intentionally reserved for a missing action backed by a
    // finalized PAID receipt. If the action disappeared for any other reason,
    // fail closed as UNKNOWN instead of presenting the Claim as successful.
    return paid
      ? { kind: 'ABSENT', receipt: paid }
      : { kind: 'UNKNOWN' };
  } catch {
    return { kind: 'UNKNOWN' };
  }
}

async function reconcileRewardClaimStateOnce(
  inviteCode: string,
  isCurrent: () => boolean,
): Promise<RewardClaimReconciliation> {
  try {
    const response = await fetchWithin(REWARD_ACTION_READ_TIMEOUT_MS, '/api/notifications/reward-actions', {
      cache: 'no-store',
    });

    if (!isCurrent()) return { kind: 'UNKNOWN' };
    if (response.status === 401 || response.status === 403) {
      notifyRewardClaimSessionInvalid();
      return { kind: 'AUTH_ERROR' };
    }

    if (!response.ok) {
      return { kind: 'UNKNOWN' };
    }

    let body: RewardActionResponse;
    try {
      body = (await response.json()) as RewardActionResponse;
    } catch {
      return { kind: 'UNKNOWN' };
    }

    if (!isCurrent()) return { kind: 'UNKNOWN' };
    const actions = Array.isArray(body.actions) ? body.actions : [];
    const action = actions.find((candidate) =>
      typeof candidate?.inviteCode === 'string' &&
      sameInviteCode(candidate.inviteCode, inviteCode) &&
      isRewardActionQueueStatus(candidate.status),
    );

    if (!action) {
      // The action endpoint intentionally omits finalized PAID rewards, but it
      // can also omit rewards that are no longer claimable. Never equate
      // disappearance with success: require an actual finalized receipt.
      return reconcileMissingAction(inviteCode, isCurrent);
    }

    return { kind: 'ACTION', action };
  } catch {
    return { kind: 'UNKNOWN' };
  }
}

export async function reconcileRewardClaimStateWithRetry(
  inviteCode: string,
  options: {
    attempts?: number;
    delayMs?: number;
    isCurrent?: () => boolean;
  } = {},
): Promise<RewardClaimReconciliation> {
  const attempts = Math.max(
    1,
    Math.min(5, Math.trunc(options.attempts ?? DEFAULT_RECONCILE_ATTEMPTS)),
  );
  const delayMs = Math.max(
    0,
    Math.min(2_000, Math.trunc(options.delayMs ?? DEFAULT_RECONCILE_DELAY_MS)),
  );

  let last: RewardClaimReconciliation = { kind: 'UNKNOWN' };

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (options.isCurrent && !options.isCurrent()) return { kind: 'UNKNOWN' };
    last = await reconcileRewardClaimStateOnce(inviteCode, options.isCurrent ?? (() => true));
    if (last.kind !== 'UNKNOWN') {
      return last;
    }

    if (attempt + 1 < attempts && delayMs > 0) {
      await delay(delayMs);
    }
  }

  return last;
}

export async function reconcileRewardClaimState(
  inviteCode: string,
  isCurrent?: () => boolean,
): Promise<RewardClaimReconciliation> {
  // Callers use this after an ambiguous Claim response. Keep the Claim button
  // disabled while a short, read-only retry window resolves ordinary transient
  // races. No retry here can create or mutate a payout.
  return reconcileRewardClaimStateWithRetry(inviteCode, { isCurrent });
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

export function dispatchRewardClaimUpdated(inviteCode?: string): void {
  if (typeof window === 'undefined') return;

  const detail: RewardClaimSignal = {
    inviteCode: normalizeInviteCode(inviteCode) ?? null,
    sentAt: Date.now(),
  };

  window.dispatchEvent(
    new CustomEvent<RewardClaimSignal>(
      REWARD_CLAIM_UPDATED_EVENT,
      { detail },
    ),
  );

  if (typeof BroadcastChannel === 'undefined') return;

  const channel = new BroadcastChannel(REWARD_CLAIM_SYNC_CHANNEL);
  try {
    channel.postMessage(detail);
  } finally {
    channel.close();
  }
}

export function subscribeRewardClaimUpdated(
  listener: (
    signal: RewardClaimSignal,
    source: RewardClaimSignalSource,
  ) => void,
): () => void {
  if (typeof window === 'undefined') {
    return () => undefined;
  }

  const onWindowEvent = (event: Event) => {
    const signal = parseRewardClaimSignal(
      (event as CustomEvent<unknown>).detail,
    ) ?? {
      inviteCode: null,
      sentAt: Date.now(),
    };
    listener(signal, 'local');
  };

  window.addEventListener(REWARD_CLAIM_UPDATED_EVENT, onWindowEvent);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(REWARD_CLAIM_SYNC_CHANNEL);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const signal = parseRewardClaimSignal(event.data);
      if (signal) listener(signal, 'broadcast');
    };
  }

  return () => {
    window.removeEventListener(REWARD_CLAIM_UPDATED_EVENT, onWindowEvent);
    channel?.close();
  };
}
