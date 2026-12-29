export type BatchCounts = {
  attempted: number; clear: number; watch: number; hold: number; failedOrPending: number;
};

/**
 * Repeats a small batch while full batches keep coming, so a busy day does not build a backlog.
 * It stops at the first unfinished item, because that one would only be picked again.
 */
export async function drainBatches(
  run: () => Promise<BatchCounts>, size: number, maxRuns: number, budgetMs: number, now: () => number = Date.now,
): Promise<BatchCounts> {
  const until = now() + budgetMs;
  const total = await run();
  let last = total;
  for (let i = 1; i < maxRuns && last.attempted >= size && last.failedOrPending === 0 && now() < until; i += 1) {
    last = await run();
    for (const key of Object.keys(total) as Array<keyof BatchCounts>) total[key] += last[key];
  }
  return total;
}
