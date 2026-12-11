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

test('vote-watcher evidence projection is unchanged and remains wired to the query', () => {
  const projection = read('src/lib/impact/voteReconcileEvidenceColumns.ts');
  const columns = projection.match(/\x60([^\x60]+)\x60/)?.[1].split(',').map(x => x.trim()).filter(Boolean);
  assert.deepEqual(columns, ["invite_code","inviter_wallet","invitee_wallet","status","reward_status","created_at","updated_at","activated_at","activation_block","activation_network","apps_completed","rewards_received","apps_completed_at","apps_completed_block","vot3_converted","vot3_converted_at","vot3_converted_block","vot3_conversion_tx_id","vot3_conversion_amount_wei","vote_completed","vote_completed_at","vote_completed_block","vote_round_id","sybil_status","sybil_risk_level","sybil_risk_score","sybil_reason","sybil_checked_at","sybil_source","impact_last_synced_block","impact_last_synced_at","impact_sync_complete_at"]);
  assert.match(cron, /import \{ invitationEvidenceColumns \} from ['"]@\/lib\/impact\/voteReconcileEvidenceColumns['"]/);
  assert.match(cron, /\.select\(invitationEvidenceColumns\)/);
});
