import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {LEASE_SECONDS, SCHEDULE_MAX_SECONDS, runSchedule} from '../src/lib/rewards/multilevelSchedule.ts';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const task = (name, run = async () => 'OK') => ({name, everySeconds: 45, leaseSeconds: LEASE_SECONDS, run});
function book(overrides = {}) {
  const log = [];
  return {log, claim: async name => { log.push(`claim ${name}`); return true; },
    done: async name => { log.push(`done ${name}`); },
    failed: async (name, error) => { log.push(`failed ${name} ${error.message}`); }, ...overrides};
}

test('one failing task is recorded and does not stop the others', async () => {
  const jobs = book();
  const out = await runSchedule([task('a', async () => { throw Error('boom'); }), task('b')], jobs);
  assert.deepEqual(out.map(o => [o.name, o.state]), [['a', 'FAILED'], ['b', 'DONE']]);
  assert.ok(jobs.log.includes('failed a boom'));
  assert.ok(jobs.log.includes('done b'));
  assert.ok(!jobs.log.includes('done a'));
});

test('a task that is not due or is already running is not run', async () => {
  let ran = false;
  const out = await runSchedule([task('a', async () => { ran = true; })], book({claim: async () => false}));
  assert.equal(out[0].state, 'SKIPPED');
  assert.equal(ran, false);
});

test('without a lease nothing runs', async () => {
  let ran = false;
  const out = await runSchedule([task('a', async () => { ran = true; })],
    book({claim: async () => { throw Error('db'); }}));
  assert.equal(out[0].state, 'FAILED');
  assert.equal(ran, false);
});

test('a lost failure record does not hide the failure', async () => {
  const out = await runSchedule([task('a', async () => { throw Error('x'); })],
    book({failed: async () => { throw Error('db'); }}));
  assert.equal(out[0].state, 'FAILED');
});

test('the lease outlasts the longest possible run', () => {
  assert.ok(LEASE_SECONDS > SCHEDULE_MAX_SECONDS && LEASE_SECONDS <= 900);
  assert.match(read('src/app/api/cron/multilevel/route.ts'),
    new RegExp(`maxDuration = ${SCHEDULE_MAX_SECONDS};`));
});

test('the live app stays untouched until the ledger is switched on', () => {
  const tasks = read('src/lib/rewards/multilevelScheduledTasks.ts');
  assert.match(tasks, /if \(!previewV2Network\(\)\) return null;/);
  const route = read('src/app/api/cron/multilevel/route.ts');
  assert.ok(route.indexOf('authorized(request, secret)') < route.indexOf('scheduledRewardTasks()'));
  assert.ok(route.indexOf("'DISABLED'") < route.indexOf('runSchedule(tasks'));
  // Claims are named within the allowed job-name format.
  for (const [, name] of tasks.matchAll(/name: '([^']+)'/g)) assert.match(name, /^[a-z0-9][a-z0-9:_-]{1,95}$/);
});

test('Vercel calls the schedule every minute', () => {
  const {crons} = JSON.parse(read('vercel.json'));
  assert.deepEqual(crons.find(c => c.path === '/api/cron/multilevel'),
    {path: '/api/cron/multilevel', schedule: '* * * * *'});
});
