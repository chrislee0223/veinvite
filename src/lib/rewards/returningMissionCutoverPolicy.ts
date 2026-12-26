/** Ends unfinished RETURNING missions at the five-level cutover (decisions 69 and 70). */
export type CutoverEvent = {event_type: string; app_id: string | null; block_number: number};
export type CutoverWindow = {dappRoundId: number; startBlock: number; events: CutoverEvent[]};
export type CutoverProof = {events: CutoverEvent[]; finalizedThroughBlock: number};

// A longer gap is left open for review, like the existing expiry sweep.
const MAX_WINDOWS = 8;

/** Every required step must be in a block before the first block of the new round. */
export function completedBeforeCutover(events: CutoverEvent[], firstBlock: number): boolean {
  const before = events.filter((event) => event.block_number < firstBlock);
  const apps = new Set(before.filter((event) => event.event_type === 'DAPP_REWARD').map((event) => event.app_id));
  return apps.size >= 3 &&
    before.some((event) => event.event_type === 'VOT3_CONVERSION') &&
    before.some((event) => event.event_type === 'ALLOCATION_VOTE');
}

export type CutoverDecision =
  | {action: 'KEEP_CURRENT_RULES'; reason: 'BEFORE_CUTOVER' | 'COMPLETED_BEFORE_CUTOVER'}
  | {action: 'WAIT'; reason: 'NOT_FINALIZED' | 'TOO_MANY_WINDOWS'}
  | {action: 'CLOSE'; finalizedBlock: number; windows: CutoverWindow[]};

/** Chain reads are injected. A failed read throws, so it can never end a mission. */
export async function decideReturningCutover({
  firstBlock, finalizedBlock, currentRoundId, originalRoundId, latestAttemptRoundId,
  firstAutomaticRoundId, activationBlock, readRoundStart, readProof,
}: {
  firstBlock: number;
  finalizedBlock: number;
  currentRoundId: number;
  originalRoundId: number;
  latestAttemptRoundId: number | null;
  firstAutomaticRoundId: number;
  activationBlock: number;
  readRoundStart: (roundId: number) => Promise<number>;
  readProof: (input: {dappRoundId: number; attemptStartBlock: number; originalActivation: boolean}) => Promise<CutoverProof>;
}): Promise<CutoverDecision> {
  if (finalizedBlock < firstBlock) return {action: 'KEEP_CURRENT_RULES', reason: 'BEFORE_CUTOVER'};

  // The current window, then any later one the sweep had not opened yet before the boundary.
  const base = latestAttemptRoundId ?? originalRoundId;
  const pending: Array<{dappRoundId: number; attemptStartBlock: number; originalActivation: boolean}> = [{
    dappRoundId: base,
    attemptStartBlock: latestAttemptRoundId === null ? activationBlock : await readRoundStart(base),
    originalActivation: latestAttemptRoundId === null,
  }];
  const firstReset = Math.max(originalRoundId + 2, firstAutomaticRoundId);
  for (let round = Math.max(firstReset, base + 2); round <= currentRoundId; round += 2) {
    const start = await readRoundStart(round);
    if (start >= firstBlock) break;
    if (pending.length === MAX_WINDOWS) return {action: 'WAIT', reason: 'TOO_MANY_WINDOWS'};
    pending.push({dappRoundId: round, attemptStartBlock: start, originalActivation: false});
  }

  const windows: CutoverWindow[] = [];
  let provenThrough = Number.MAX_SAFE_INTEGER;
  for (const window of pending) {
    const proof = await readProof(window);
    if (completedBeforeCutover(proof.events, firstBlock)) {
      return {action: 'KEEP_CURRENT_RULES', reason: 'COMPLETED_BEFORE_CUTOVER'};
    }
    provenThrough = Math.min(provenThrough, proof.finalizedThroughBlock);
    windows.push({dappRoundId: window.dappRoundId, startBlock: window.attemptStartBlock, events: proof.events});
  }
  // A node behind the boundary cannot prove that no vote was made just before it.
  if (provenThrough < firstBlock) return {action: 'WAIT', reason: 'NOT_FINALIZED'};
  return {action: 'CLOSE', finalizedBlock: provenThrough, windows};
}
