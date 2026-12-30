import type { MissionAttemptDisplay } from '@/lib/rewards/missionAutoResetDisplay';

type ProgressRow = {
  status: string;
  apps_completed: number;
  apps_completed_at?: string | null;
  vot3_converted: boolean;
  vot3_converted_at?: string | null;
  vote_completed: boolean;
};

type AttemptProgress = Pick<
  MissionAttemptDisplay,
  | 'appsCompleted'
  | 'appsCompletedAt'
  | 'vot3Converted'
  | 'conversionAt'
  | 'voteCompleted'
  | 'voteObserved'
>;

const SETTLED_STATUSES = ['PENDING_ACCEPTANCE', 'COMPLETED', 'CANCELLED'];

/**
 * While a mission is open, the invitation row keeps the first try and a
 * restarted mission is tracked per attempt. Once the mission is complete, the
 * row itself holds the final evidence and must be used as it is.
 */
export function readsCurrentAttempt(row: ProgressRow): boolean {
  return !SETTLED_STATUSES.includes(row.status) && row.vote_completed !== true;
}

export function withCurrentAttempt<T extends ProgressRow>(
  row: T,
  attempt: AttemptProgress | undefined,
): T {
  if (!attempt || !readsCurrentAttempt(row)) return row;
  return {
    ...row,
    apps_completed: attempt.appsCompleted,
    apps_completed_at: attempt.appsCompletedAt,
    vot3_converted: attempt.vot3Converted,
    vot3_converted_at: attempt.conversionAt,
    vote_completed: attempt.voteObserved ?? attempt.voteCompleted,
  };
}

/** Used when the current attempt cannot be read: claim no progress at all. */
export function withoutProgress<T extends ProgressRow>(row: T): T {
  if (!readsCurrentAttempt(row)) return row;
  return {
    ...row,
    apps_completed: 0,
    apps_completed_at: null,
    vot3_converted: false,
    vot3_converted_at: null,
  };
}
