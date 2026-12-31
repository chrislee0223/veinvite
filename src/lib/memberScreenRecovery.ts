import { fetchWithin } from './fetchWithin.ts';

export class ClaimBodyUnreadable extends Error {}

/** Retry only an ambiguous POST delivery or an unreadable successful reply. */
export async function claimWithLostAnswerRetry(
  url: string, init: RequestInit, timeoutMs = 60_000,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    if (init.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    try {
      const response = await fetchWithin(timeoutMs, url, init);
      // Explicit HTTP refusals are authoritative, even if their body is broken.
      if (!response.ok) return response;
      try { await response.clone().json(); } catch { throw new ClaimBodyUnreadable(); }
      if (init.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      return response;
    } catch (error) {
      if (attempt !== 0 || init.signal?.aborted || !(error instanceof ClaimBodyUnreadable || error instanceof TypeError || (error instanceof Error && error.name === 'AbortError'))) throw error;
    }
  }
}

/** 'vote' is read as soon as the resume cooldown allows; only button presses are paced. */
export type ProgressCheck = 'auto' | 'vote' | 'manual';

/** A single active reconciliation; a confirmed vote or a press may request one trailing read. */
export function createProgressReconciler({
  sync, onState, cooldownMs, signal,
}: {
  sync: () => Promise<unknown>;
  onState: (state: { busy: boolean; failed: boolean }) => void;
  cooldownMs: number;
  signal: AbortSignal;
}) {
  let syncInFlight = false;
  let lastSyncAt = -Infinity;
  let failures = 0;
  let queued: 'vote' | 'manual' | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Preserve the resume cooldown. Manual checks are paced, and all sources
  // share a rolling budget below the server's 240/hour limit.
  const starts: number[] = [];
  const nextDelay = (kind: ProgressCheck) => {
    const now = Date.now();
    while (starts.length && starts[0] <= now - 3_600_000) starts.shift();
    const spacing = kind === 'manual' ? Math.max(cooldownMs, 16_000) : cooldownMs;
    return Math.max(0, lastSyncAt + spacing - now,
      starts.length >= 239 ? starts[0] + 3_600_001 - now : 0);
  };
  const emit = () => {
    if (!signal.aborted) onState({ busy: syncInFlight || queued !== null, failed: failures >= 2 });
  };
  const request = (kind: ProgressCheck = 'auto') => {
    if (signal.aborted) return;
    const delay = nextDelay(kind);
    if (syncInFlight || delay > 0) {
      if (kind !== 'auto' && queued !== 'vote') {
        queued = kind;
        emit();
        if (!syncInFlight) {
          clearTimeout(timer);
          timer = setTimeout(() => { timer = undefined; request(kind); }, delay);
        }
      }
      return;
    }
    clearTimeout(timer);
    timer = undefined;
    queued = null;
    syncInFlight = true;
    lastSyncAt = Date.now();
    starts.push(lastSyncAt);
    emit();
    void (async () => {
      try {
        await sync();
        failures = 0;
      } catch {
        failures++;
      } finally {
        syncInFlight = false;
        if (signal.aborted) return;
        if (queued) {
          const next = queued;
          queued = null;
          request(next);
        }
        emit();
      }
    })();
  };
  signal.addEventListener('abort', () => { clearTimeout(timer); }, { once: true });
  return request;
}

/** Retry the optional home read quietly; after three failures wait for resume. */
export function createMissionReadRecovery({
  read, signal,
}: {
  read: () => Promise<'done' | 'unauthorized' | 'retry'>;
  signal: AbortSignal;
}) {
  let failures = 0;
  let busy = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    if (signal.aborted || busy || stopped) return;
    clearTimeout(timer);
    timer = undefined;
    busy = true;
    let result: 'done' | 'unauthorized' | 'retry' = 'retry';
    try { result = await read(); } catch { /* quiet recovery */ }
    busy = false;
    if (signal.aborted) return;
    if (result !== 'retry') {
      stopped = true;
      return;
    }
    failures++;
    if (failures <= 2) timer = setTimeout(() => void run(), failures === 1 ? 3_000 : 10_000);
  };
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  return {
    start: () => void run(),
    resume: () => { if (failures >= 3) void run(); },
  };
}

/** Lock immediately, before React can render the disabled vote button. */
export function createVoteSubmissionGate() {
  let locked = false;
  return {
    begin: () => {
      if (locked) return false;
      locked = true;
      return true;
    },
    failed: () => { locked = false; },
  };
}
