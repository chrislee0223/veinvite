export const OFFSET_RETRY_MS = 45_000;

export function offsetWei(value: unknown): string | null {
  return typeof value === 'string' && /^\d{1,78}$/.test(value) ? value : null;
}

/** A failed read is not an amount. Keep an exact, wallet-scoped last answer. */
export function offsetAnswer(data: unknown, error?: { code?: string } | null): string | null {
  if (error) return error.code === 'PGRST202' ? '0' : null;
  return offsetWei((data as { outstandingWei?: unknown } | null)?.outstandingWei);
}

export type OffsetReadState = { wallet: string; value: string | null; retryAt: number | null; retried: boolean };

export function rememberOffset(previous: OffsetReadState | null, wallet: string, answer: unknown, now: number): OffsetReadState {
  const same = previous?.wallet === wallet ? previous : null;
  const value = offsetWei(answer);
  if (value !== null) return { wallet, value, retryAt: null, retried: false };
  const retained = same?.value ?? null;
  return {
    wallet, value: retained,
    retryAt: retained === null && !same?.retried ? same?.retryAt ?? now + OFFSET_RETRY_MS : null,
    retried: same?.retried ?? false,
  };
}

export function consumeOffsetRetry(state: OffsetReadState, now: number): OffsetReadState {
  return state.retryAt !== null && now >= state.retryAt
    ? { ...state, retryAt: null, retried: true } : state;
}
