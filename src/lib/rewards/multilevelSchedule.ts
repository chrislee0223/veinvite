/**
 * When each five-level reward worker runs. Vercel calls the route every minute; the job lease decides
 * which tasks are due, so a missed minute only delays a task and two runs never overlap.
 */
export type ScheduledTask = {
  name: string;
  /** Minimum seconds since the last completed run. Slightly under the period to absorb timer drift. */
  everySeconds: number;
  /** Released early on completion. Must outlast the function limit. */
  leaseSeconds: number;
  run: () => Promise<unknown>;
};
export type TaskOutcome = {name: string; state: 'DONE' | 'SKIPPED' | 'FAILED'; result?: unknown};

/** The route must end before this so a killed run cannot overlap its successor. */
export const SCHEDULE_MAX_SECONDS = 300;
export const LEASE_SECONDS = 330;

export type JobBook = {
  claim: (name: string, everySeconds: number, leaseSeconds: number) => Promise<boolean>;
  done: (name: string) => Promise<void>;
  failed: (name: string, error: unknown) => Promise<void>;
};

async function runTask(task: ScheduledTask, book: JobBook): Promise<TaskOutcome> {
  const {name} = task;
  try {
    if (!await book.claim(name, task.everySeconds, task.leaseSeconds)) return {name, state: 'SKIPPED'};
  } catch {
    return {name, state: 'FAILED'};
  }
  try {
    const result = await task.run();
    await book.done(name);
    return {name, state: 'DONE', result};
  } catch (error) {
    // Failing to record the failure leaves the lease in place; it expires by itself.
    await book.failed(name, error).catch(() => undefined);
    return {name, state: 'FAILED'};
  }
}

/** One stalled or failing task never stops another. */
export function runSchedule(tasks: readonly ScheduledTask[], book: JobBook): Promise<TaskOutcome[]> {
  return Promise.all(tasks.map(task => runTask(task, book)));
}
