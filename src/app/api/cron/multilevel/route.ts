import {timingSafeEqual} from 'node:crypto';
import {NextRequest, NextResponse} from 'next/server';
import {markCronJobFailed, markCronJobSucceeded, tryClaimCronJob} from '@/lib/monitoring/cronHeartbeat';
import {runSchedule} from '@/lib/rewards/multilevelSchedule';
import {scheduledRewardTasks} from '@/lib/rewards/multilevelScheduledTasks';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(request: NextRequest, secret: string) {
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function GET(request: NextRequest) {
  const reply = (status: number, body: unknown) =>
    NextResponse.json(body, {status, headers: {'Cache-Control': 'no-store'}});
  const secret = process.env.CRON_SECRET;
  if (!secret) return reply(503, {error: 'CRON_SECRET_UNCONFIGURED'});
  if (!authorized(request, secret)) return reply(401, {error: 'UNAUTHORIZED'});
  const tasks = scheduledRewardTasks();
  if (!tasks) return reply(200, {ok: true, state: 'DISABLED'});
  const outcomes = await runSchedule(tasks, {
    claim: tryClaimCronJob, done: markCronJobSucceeded, failed: markCronJobFailed,
  });
  const failed = outcomes.filter(o => o.state === 'FAILED').map(o => o.name);
  if (failed.length) console.error('VeInvite reward schedule failed', failed);
  // Names and states only. Task results stay in the server.
  return reply(failed.length ? 503 : 200, {ok: !failed.length, tasks: outcomes.map(({name, state}) => ({name, state}))});
}
