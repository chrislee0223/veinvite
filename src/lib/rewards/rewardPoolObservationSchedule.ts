import 'server-only';

import {
  markCronJobFailed,
  markCronJobSucceeded,
  tryClaimCronJob,
} from '@/lib/monitoring/cronHeartbeat';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import { VEINVITE_APP_ID } from '@/lib/rewards/onchainPool';
import {
  readLatestRewardPoolObservation,
  refreshRewardPoolObservation,
} from '@/lib/rewards/rewardPoolObservation';
import {
  isRewardPoolObservationRefreshDue,
  REWARD_POOL_OBSERVATION_CHECK_INTERVAL_SECONDS,
} from '@/lib/rewards/rewardPoolObservationSchedulePolicy';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';

const JOB = 'vote-reconcile:reward-pool-observation';
const LEASE_SECONDS = 360; // Longer than the enclosing 300s Vercel function.
const READ_TIMEOUT_MS = 8_000;

type RefreshResult = {
  status: 'DISABLED' | 'NOT_DUE' | 'FRESH' | 'DEFERRED' | 'REFRESHED' | 'FAILED';
  generatedAt?: string;
};

/** Reuse the minute worker; only observe the physical pool, never settle rewards. */
export async function runScheduledRewardPoolObservationRefresh(): Promise<RefreshResult> {
  if (process.env.VEINVITE_ELASTIC_COHORT_ENABLED !== 'true') {
    return { status: 'DISABLED' };
  }
  let claimed = false;
  try {
    claimed = await tryClaimCronJob(
      JOB, REWARD_POOL_OBSERVATION_CHECK_INTERVAL_SECONDS, LEASE_SECONDS,
    );
    if (!claimed) return { status: 'NOT_DUE' };

    const { network } = getVeBetterNetworkConfig();
    const input = { network, appId: VEINVITE_APP_ID };
    const read = () => readLatestRewardPoolObservation({
      ...input, signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    const previous = await read();
    if (previous && !isRewardPoolObservationRefreshDue(previous.generatedAt, Date.now())) {
      await markCronJobSucceeded(JOB);
      return { status: 'FRESH', generatedAt: previous.generatedAt };
    }

    // Same distributed throttle as the existing normal public estimate path.
    // A failed attempt cannot cause one heavy on-chain read every minute.
    const limited = await enforceRateLimits([{
      scope: 'public-reward-forecast-refresh',
      subject: `${network}:${VEINVITE_APP_ID}`,
      limit: 1,
      windowSeconds: 15 * 60,
    }]);
    if (limited) {
      if (limited.status !== 429) throw new Error('Reward pool refresh throttle unavailable');
      // Another refresh may be in flight. Do not fabricate a successful
      // heartbeat; the bounded lease expires and the next worker retries.
      return { status: 'DEFERRED' };
    }

    // Recheck after claiming the shared throttle in case a request just
    // completed. Existing allocation/reservation workers remain independent.
    const latest = await read();
    if (latest && !isRewardPoolObservationRefreshDue(latest.generatedAt, Date.now())) {
      await markCronJobSucceeded(JOB);
      return { status: 'FRESH', generatedAt: latest.generatedAt };
    }

    const refreshed = await refreshRewardPoolObservation(input);
    if (!refreshed ||
        isRewardPoolObservationRefreshDue(refreshed.generatedAt, Date.now())) {
      throw new Error('Verified reward pool observation unavailable');
    }
    await markCronJobSucceeded(JOB);
    return { status: 'REFRESHED', generatedAt: refreshed.generatedAt };
  } catch (error) {
    // Never let a display-only failure fail the parent vote/payout worker.
    console.warn('Scheduled reward pool observation refresh failed:', error);
    if (claimed) {
      try {
        await markCronJobFailed(JOB, error);
      } catch (heartbeatError) {
        console.warn('Reward pool observation heartbeat failed:', heartbeatError);
      }
    }
    return { status: 'FAILED' };
  }
}
