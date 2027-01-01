/** A read that has not answered by now may never do so. The next caller starts its own. */
export const SHARE_RUNNING_MS = 5_000;

/** Share only work that is still running, scoped to its key. */
export function inFlightRead<T>(read: (key: string) => Promise<T>, now = Date.now) {
  const pending = new Map<string, { promise: Promise<T>; until: number }>();
  return (key: string): Promise<T> => {
    const current = pending.get(key);
    if (current && now() < current.until) return current.promise;
    const entry: { promise: Promise<T>; until: number } = {
      until: now() + SHARE_RUNNING_MS,
      promise: Promise.resolve().then(() => read(key)).finally(() => {
        // A slow read must not remove the one that replaced it.
        if (pending.get(key) === entry) pending.delete(key);
      }),
    };
    pending.set(key, entry);
    return entry.promise;
  };
}

/** One readiness check at a time, with separate lifetimes for success and failure. */
export function timedSharedRead<T>(read: () => Promise<T>, successMs: number, failureMs: number, now = Date.now) {
  let cached: { promise: Promise<T>; expires: number } | undefined;
  return (): Promise<T> => {
    if (cached && now() < cached.expires) return cached.promise;
    const entry: { promise: Promise<T>; expires: number } = {
      expires: now() + SHARE_RUNNING_MS,
      promise: Promise.resolve().then(read).then(
        value => { entry.expires = now() + successMs; return value; },
        error => { entry.expires = now() + failureMs; throw error; },
      ),
    };
    cached = entry;
    return entry.promise;
  };
}

/** Every authenticated read is limited before joining shared work. */
export async function limitedRead<T, E>(
  wallet: string, limit: (key: string) => Promise<E | null>, read: (key: string) => Promise<T>,
): Promise<{ limited: E } | { data: T }> {
  const denied = await limit(wallet);
  return denied !== null ? { limited: denied } : { data: await read(wallet) };
}
