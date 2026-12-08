// Pure operational classification; this threshold never authorizes payment.
export const SUBMITTED_PAYOUT_STALL_MS = 15 * 60_000;

export type StalledSubmittedPayout = {
  roundId: string;
  txId: string;
  registeredAt: string;
};

export function submittedPayoutStallCutoff(nowMs: number): string {
  return new Date(nowMs - SUBMITTED_PAYOUT_STALL_MS).toISOString();
}

export function describeSubmittedPayoutStall(
  stalled: StalledSubmittedPayout,
  recovery: {
    roundId: string | null;
    txId: string | null;
    status: string;
    reason?: string;
    finality?: { receiptBlock: number; finalizedBlock: number };
  },
): string {
  // Do not attribute a newer round's evidence to the older unsettled one.
  const same = recovery.roundId === stalled.roundId && recovery.txId === stalled.txId;
  const state = same ? recovery.status : 'NOT_RECONCILED_THIS_PASS';
  const reason = same ? recovery.reason ?? 'NO_DETAIL' : recovery.status;
  const finality = same && recovery.finality
    ? ` receiptBlock=${recovery.finality.receiptBlock} finalizedBlock=${recovery.finality.finalizedBlock}`
    : '';
  return `SUBMITTED_PAYOUT_RECOVERY_STALLED round=${stalled.roundId} tx=${stalled.txId} since=${stalled.registeredAt} status=${state} reason=${reason}${finality}`;
}
