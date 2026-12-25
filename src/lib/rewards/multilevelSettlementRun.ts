/**
 * Settles one finished round: collect activity, review each event, then seal.
 * The database owns the order, the lease and the final check; this only drives it within a time limit.
 */
export type SettleItem = {wallet: string; kind: 'ACTIVITY' | 'ONBOARDING' | 'ACTIVE'; attempts: number; settled: boolean;
  /** ONBOARDING only: the recorded mission state and the block where the counted attempt began. */
  status?: string; block?: number; originalBlock?: number};
export type SettleTicket = {
  phase: 'IDLE' | 'BUSY' | 'FUNDING_REQUIRED' | 'WAITING' | 'REVIEW' | 'PROMOTE' | 'SEAL';
  round?: number; lease?: string; stage?: 'ACTIVITY' | 'EVENTS'; items?: SettleItem[]; events?: number;
  firstRound?: number; firstBlock?: number; activated?: string;
};
export type ItemResult = {
  state: 'DONE' | 'EXCLUDED' | 'REVIEW' | 'RETRY';
  reason?: string; fingerprint?: string; revision?: number; observation?: unknown; packet?: unknown;
};
export type SettleWork = {
  take: () => Promise<SettleTicket>;
  /** Prepares what all items of a batch share, then returns the check for one item. */
  review: (ticket: SettleTicket) => Promise<(item: SettleItem) => Promise<ItemResult>>;
  record: (ticket: SettleTicket, item: SettleItem, result: ItemResult) => Promise<void>;
  promote: (ticket: SettleTicket) => Promise<{phase: string; events?: number}>;
  seal: (round: number, events: number) => Promise<unknown>;
  release: (ticket: SettleTicket) => Promise<void>;
  now?: () => number;
};

const PARALLEL = 4;

/** Reasons that prove the result does not count. Anything else unclear is left for a person. */
const EXCLUDE = new Set([
  'SYBIL_OR_WALLET_RESTRICTED', 'LIFETIME_FIRST_ONBOARDING_ALREADY_USED_OR_UNKNOWN',
  'LEGACY_NO_COMPLETED_ONBOARDING', 'LEGACY_HISTORICALLY_INVALIDATED', 'LEGACY_CURRENT_WALLET_RESTRICTED', 'LEGACY_ONBOARDING_NOT_OLDER_THAN_ROUND',
]);
const RETRY = new Set(['CONSENSUS_FINALITY_UNCONFIRMED', 'ROUND_NOT_CLOSED_OR_UNMATURED']);

export function classifyRejection(reasons: readonly string[]): Pick<ItemResult, 'state' | 'reason'> {
  const reason = reasons.join(',').slice(0, 200) || 'UNKNOWN';
  if (reasons.some(r => EXCLUDE.has(r))) return {state: 'EXCLUDED', reason};
  if (reasons.length && reasons.every(r => RETRY.has(r))) return {state: 'RETRY', reason};
  return {state: 'REVIEW', reason};
}

async function reviewBatch(ticket: SettleTicket, work: SettleWork) {
  const check = await work.review(ticket);
  const queue = [...ticket.items!];
  await Promise.all(Array.from({length: PARALLEL}, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      let result: ItemResult;
      try { result = await check(item); }
      catch (error) {
        // A failed read is not evidence. Try again later instead of dropping a reward.
        result = {state: 'RETRY', reason: error instanceof Error ? error.message.slice(0, 200) : 'READ_FAILED'};
      }
      await work.record(ticket, item, result);
    }
  }));
}

export async function runSettlement(work: SettleWork, limitMs = 180_000) {
  const now = work.now ?? Date.now;
  const start = now();
  let checked = 0;
  while (now() - start < limitMs) {
    const ticket = await work.take();
    if (!ticket.lease) return {phase: ticket.phase, checked};
    try {
      if (ticket.phase === 'REVIEW') {
        await reviewBatch(ticket, work);
        checked += ticket.items!.length;
        continue;
      }
      let events = ticket.events;
      if (ticket.phase === 'PROMOTE') {
        const result = await work.promote(ticket);
        if (result.phase !== 'SEAL') continue;
        events = result.events;
      }
      await work.seal(ticket.round!, events ?? 0);
      return {phase: 'SEALED', round: ticket.round, checked};
    } finally {
      await work.release(ticket);
    }
  }
  return {phase: 'CONTINUES', checked};
}
