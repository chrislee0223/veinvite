import 'server-only';
import {markCronJobFailed, markCronJobSucceeded, tryClaimCronJob} from '@/lib/monitoring/cronHeartbeat';
import {rehearsalNetwork} from './multilevelPreviewConfig';
import {runSchedule} from './multilevelSchedule';
import {scheduledRewardTasks} from './multilevelScheduledTasks';
import {prepareTestAppSigner} from './testAppSigner';

/** Runs the same jobs as /api/cron/multilevel. Job leases keep the pace and stop overlapping runs. */
export async function runTestAppSchedule() {
  if (rehearsalNetwork() !== 'testnet-staging' || !prepareTestAppSigner()) return;
  const tasks = scheduledRewardTasks();
  if (!tasks) return;
  const outcomes = await runSchedule(tasks, {
    claim: tryClaimCronJob, done: markCronJobSucceeded, failed: markCronJobFailed,
  });
  const failed = outcomes.filter(o => o.state === 'FAILED').map(o => o.name);
  if (failed.length) console.error('VeInvite test app schedule failed', failed);
}
