import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  isRewardPoolObservationRefreshDue,
  REWARD_POOL_OBSERVATION_REFRESH_AGE_MS,
  REWARD_POOL_OBSERVATION_CHECK_INTERVAL_SECONDS,
} from '../src/lib/rewards/rewardPoolObservationSchedulePolicy.ts';

const now = Date.parse('2026-12-11T14:48:00Z');
const timestamp = (age) => new Date(now - age).toISOString();
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const worker = read('src/lib/rewards/rewardPoolObservationSchedule.ts');
const cron = read('src/app/api/cron/vote-reconcile/route.ts');
const estimate = read('src/app/api/rewards/estimate/route.ts');

test('fresh observation skips heavy reads and the refresh target leaves room for retries', () => {
  const age = REWARD_POOL_OBSERVATION_REFRESH_AGE_MS;
  assert.equal(isRewardPoolObservationRefreshDue(timestamp(age - 1), now), false);
  assert.equal(isRewardPoolObservationRefreshDue(timestamp(age), now), true);
  assert.equal(isRewardPoolObservationRefreshDue(timestamp(75 * 60_000), now), true);
  assert.ok(age + REWARD_POOL_OBSERVATION_CHECK_INTERVAL_SECONDS * 1000 < 75 * 60_000);
});

test('missing, invalid and excessive future timestamps require a real refresh', () => {
  for (const at of [null, undefined, '', 'bad', timestamp(-120_001)]) {
    assert.equal(isRewardPoolObservationRefreshDue(at, now), true);
  }
  assert.equal(isRewardPoolObservationRefreshDue(timestamp(-120_000), now), false);
});

test('worker uses existing distributed cadence and shared public throttle before observing', () => {
  assert.match(worker, /tryClaimCronJob\(\s*JOB, REWARD_POOL_OBSERVATION_CHECK_INTERVAL_SECONDS, LEASE_SECONDS/);
  assert.ok(worker.indexOf('await tryClaimCronJob') < worker.indexOf('await refreshRewardPoolObservation'));
  assert.match(worker, /scope: 'public-reward-forecast-refresh'/);
  assert.match(estimate, /scope: 'public-reward-forecast-refresh'/);
  assert.match(worker, /windowSeconds: 15 \* 60/);
  assert.match(worker, /if \(limited.status !== 429\)/);
  assert.match(worker, /return \{ status: 'DEFERRED' \}/);
  assert.match(worker, /if \(!refreshed \|\|/);
  assert.match(worker, /await markCronJobFailed\(JOB, error\)/);
  assert.doesNotMatch(worker, /syncVeInviteAllocationReceipts|runAutomaticRewardPayout|reserveEligibleReferralRewards|runSybilV2/);
});

test('existing authorized minute job invokes observation after critical work without changing cron schedules', () => {
  const call = cron.indexOf('await runScheduledRewardPoolObservationRefresh()');
  assert.ok(call > cron.indexOf('await runScheduledRewardMaintenance()'));
  assert.ok(call > cron.lastIndexOf('await markCronJobSucceeded('));
  assert.ok(call > cron.indexOf("runMissionAutoResetSweepSafe('expiry')"));
  const config = JSON.parse(read('vercel.json'));
  assert.ok(config.crons.some((job) => job.path === '/api/cron/vote-reconcile'));
  assert.ok(!config.crons.some((job) => job.path.includes('reward-pool-observation')));
});
