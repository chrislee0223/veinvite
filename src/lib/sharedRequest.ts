/** Share only work that is still running, scoped to its key. */
export function inFlightRead<T>(read: (key: string) => Promise<T>) {
  const pending = new Map<string, Promise<T>>();
  return (key: string): Promise<T> => {
    const current = pending.get(key);
    if (current) return current;
    const request = Promise.resolve().then(() => read(key)).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}

/** One readiness check at a time, with separate lifetimes for success and failure. */
export function timedSharedRead<T>(read: () => Promise<T>, successMs: number, failureMs: number, now = Date.now) {
  let cached: { promise: Promise<T>; expires: number } | undefined;
  return (): Promise<T> => {
    if (cached && now() < cached.expires) return cached.promise;
    const entry: { promise: Promise<T>; expires: number } = {
      expires: Infinity,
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
