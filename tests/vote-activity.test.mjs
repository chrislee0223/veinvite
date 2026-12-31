import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync('src/lib/vebetter/voteActivity.ts', 'utf8');
const route = readFileSync('src/app/api/invites/mine/activity/route.ts', 'utf8');
const row = readFileSync('src/components/game/VoteActivity.tsx', 'utf8');
const screen = readFileSync('src/components/game/MissionScreen.tsx', 'utf8');
const copy = readFileSync('src/lib/i18n/game/activityCopy.ts', 'utf8');

const source = server.match(/export function voteActivitySteps\([\s\S]*?\n\}/u)[0]
  .replace('export ', '')
  .replace(/: number/gu, '');
const steps = new Function(`${source}; return voteActivitySteps;`)();

test('the steps follow the amount VeBetterDAO asks for', () => {
  assert.deepEqual(steps(300, 400, 100), { required: 4, done: 3 });
  assert.deepEqual(steps(300, 300, 100), { required: 3, done: 3 });
  assert.deepEqual(steps(0, 400, 100), { required: 4, done: 0 });
  assert.deepEqual(steps(950, 400, 100), { required: 4, done: 4 });
  assert.deepEqual(steps(399, 401, 100), { required: 5, done: 3 });
  assert.match(server, /read\.thresholdPoPScore\(\)/u);
  assert.match(server, /read\.roundsForCumulativeScore\(\)/u);
  assert.doesNotMatch(server, /\b400\b|\b300\b|0x[0-9a-fA-F]{40}/u);
});

test('only the signed-in friend reads their own activity, and nothing about checks leaks', () => {
  assert.match(route, /requireWalletSession\(\{ request, expectedWallet: wallet \}\)/u);
  assert.doesNotMatch(server + route, /sybil|signaledCounter|supabase/iu);
});

test('a failed read hides the row and is never shown as zero', () => {
  assert.match(route, /status: 503/u);
  assert.match(row, /return isActivity\(data\?\.activity\) \? data\.activity : null/u);
  assert.match(row, /activity => setState\(\{ wallet, activity \}\)/u);
  assert.match(row, /\(\) => setState\(\{ wallet, activity: null \}\)/u);
  assert.match(row, /if \(!state\) return null/u);
});

test('the row belongs to the vote step and leaves one gold button', () => {
  assert.match(screen, /useVoteActivity\(wallet, current === 'vote'\)/u);
  assert.match(screen, /needsActivity \? 'gx-btn quiet' : 'gx-btn'/u);
});

test('all 29 languages say which rounds count', () => {
  const rows = [...copy.matchAll(/^ {2}'?([a-z-]+)'?: \[.*\{n\}.*\],$/gmu)].map((match) => match[1]);
  assert.equal(new Set(rows).size, 29);
});
