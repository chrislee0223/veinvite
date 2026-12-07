// Only a valid finalized height behind a newly verified activation can defer.
// Missing/malformed RPC data and persistent lag must remain real failures.
const MAX_ACTIVATION_WAIT_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVATION_WAIT_BLOCKS = 720;

const positiveBlock = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

export class OriginalMissionFinalityPending extends Error {
  readonly activationBlock: number;
  readonly finalizedBlock: number;
  readonly ageMs: number;

  constructor(activationBlock: number, finalizedBlock: number, ageMs: number) {
    super('Original mission activation awaiting finality');
    this.name = 'OriginalMissionFinalityPending';
    this.activationBlock = activationBlock;
    this.finalizedBlock = finalizedBlock;
    this.ageMs = ageMs;
  }
}

// A single bounded retry of the read, never of a mutation or mission scan.
// Valid but behind-finality results are retried by the existing sweep rotation.
export async function readOriginalFinalizedHeight(
  read: () => Promise<unknown>,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 250)),
): Promise<number> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const height = await read();
      if (positiveBlock(height)) return height;
      lastError = new Error('Invalid finalized block response');
    } catch (error) {
      lastError = error;
    }
    if (attempt === 0) await pause();
  }
  throw new Error('Original mission finality unavailable after retry', { cause: lastError });
}

export function requireOriginalActivationFinality(
  activationBlock: number,
  finalizedBlock: number,
  activatedAt: unknown,
  nowMs: number,
): number {
  if (!positiveBlock(activationBlock) || !positiveBlock(finalizedBlock)) {
    throw new Error('Invalid original mission finality heights');
  }
  if (finalizedBlock >= activationBlock) return finalizedBlock;
  const ageMs = typeof activatedAt === 'string' ? nowMs - Date.parse(activatedAt) : NaN;
  if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < MAX_ACTIVATION_WAIT_MS &&
      activationBlock - finalizedBlock <= MAX_ACTIVATION_WAIT_BLOCKS) {
    throw new OriginalMissionFinalityPending(activationBlock, finalizedBlock, ageMs);
  }
  throw new Error(`Original mission finality unavailable: activationBlock=${activationBlock}, finalizedBlock=${finalizedBlock}, activationAgeMs=${ageMs}`);
}
