import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {OPERATOR_ALERTS, operatorAlerts} from '../src/lib/monitoring/operatorAlertCopy.ts';
import {REWARD_SCHEDULE_JOBS, staleRewardScheduleCodes} from '../src/lib/monitoring/reliabilityWatchPolicy.ts';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-25T03:10:00Z');

test('each alert says what happened and what to do, without identifiers', () => {
  for (const [code, [title, action]] of Object.entries(OPERATOR_ALERTS)) {
    assert.ok(title.length > 5 && action.length > 10, code);
    assert.doesNotMatch(title + action, /0x|[A-Z]{3,}_/u, code);
  }
});

test('repeats within an hour stay together and a later recurrence is a new alert', () => {
  const key = now => operatorAlerts(['PAYMENT_DELAY'], now)[0].fingerprint.join();
  assert.equal(key(NOW), key(NOW + 20 * 60_000));
  assert.notEqual(key(NOW), key(NOW + 3 * 3_600_000));
  assert.equal(operatorAlerts(['PAYMENT_DELAY', 'PAYMENT_DELAY'], NOW).length, 1);
});

test('normal waiting at the start of a round sends nothing', () => {
  assert.deepEqual(operatorAlerts(['ROUND_NOT_OPEN', 'FUNDING_UNVERIFIED'], NOW), []);
});

test('every alarm the workers can raise has its own wording', () => {
  const sql = read('docs/staged-sql/20261225_multilevel_settlement_preview_v2.sql');
  const listed = sql.match(/x NOT IN\s*\(([^)]*)\)/u)[1].match(/[A-Z_0-9]+/gu);
  const raised = [...read('src/lib/rewards/multilevelCycle.ts').matchAll(/'([A-Z][A-Z_0-9]{5,})'/gu)].map(m => m[1])
    .filter(code => /DELAY|REVIEW|FAILED|UNAVAILABLE|UNFUNDED|UNVERIFIED|NOT_OPEN/u.test(code));
  for (const code of [...listed, ...raised]) assert.ok(Object.hasOwn(OPERATOR_ALERTS, code), code);
  for (const code of raised) assert.ok(listed.includes(code), `${code} would be refused by the alarm ledger`);
});

test('a stopped schedule is reported only while the ledger is on', () => {
  const at = minutes => new Date(NOW - minutes * 60_000).toISOString();
  const rows = REWARD_SCHEDULE_JOBS.map(({name}) => ({job_name: name, last_succeeded_at: at(2)}));
  assert.deepEqual(staleRewardScheduleCodes([], NOW, false), []);
  assert.deepEqual(staleRewardScheduleCodes(rows, NOW, true), []);
  rows[0].last_succeeded_at = at(16);
  assert.deepEqual(staleRewardScheduleCodes(rows, NOW, true), ['CRON_STALE:multilevel:transfers']);
  rows[0] = {job_name: rows[0].job_name, last_succeeded_at: null, created_at: at(3)};
  assert.deepEqual(staleRewardScheduleCodes(rows, NOW, true), []);
  const scheduled = [...read('src/lib/rewards/multilevelScheduledTasks.ts').matchAll(/name: '([^']+)'/gu)].map(m => m[1]);
  assert.deepEqual(scheduled.sort(), REWARD_SCHEDULE_JOBS.map(j => j.name).sort());
});
