import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  OriginalMissionFinalityPending,
  readOriginalFinalizedHeight,
  requireOriginalActivationFinality,
} from '../src/lib/rewards/missionOriginalFinality.ts';

const activation = 26613412;
const now = Date.parse('2026-12-07T19:25:00Z');
const recent = '2026-12-07T18:10:45Z';
const noPause = async () => {};

test('confirmed activation is accepted without changing the proof height', () => {
  assert.equal(requireOriginalActivationFinality(activation, activation, recent, now), activation);
  assert.equal(requireOriginalActivationFinality(activation, activation + 10, recent, now), activation + 10);
});

test('recent valid behind-activation height is typed pending, not proof', () => {
  assert.throws(() => requireOriginalActivationFinality(activation, activation - 12, recent, now),
    error => error instanceof OriginalMissionFinalityPending &&
      error.activationBlock === activation && error.finalizedBlock === activation - 12);
});

test('old, excessive, malformed and future-dated lag is not suppressed', () => {
  for (const [height, at] of [
    [activation - 1, '2026-12-07T17:25:00Z'],
    [activation - 721, recent],
    [activation - 1, null],
    [activation - 1, 'invalid'],
    [activation - 1, '2026-12-08T00:00:00Z'],
    [0, recent], [NaN, recent],
  ]) {
    assert.throws(() => requireOriginalActivationFinality(activation, height, at, now),
      error => error instanceof Error && !(error instanceof OriginalMissionFinalityPending));
  }
});

test('RPC retry is bounded and a valid height is returned unchanged', async () => {
  let calls = 0;
  assert.equal(await readOriginalFinalizedHeight(async () => {
    if (++calls === 1) throw new Error('temporary transport');
    return activation;
  }, noPause), activation);
  assert.equal(calls, 2);
  calls = 0;
  assert.equal(await readOriginalFinalizedHeight(async () => { calls++; return activation - 1; }, noPause), activation - 1);
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(readOriginalFinalizedHeight(async () => { calls++; return null; }, noPause), /unavailable after retry/);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(readOriginalFinalizedHeight(async () => { calls++; throw Error('offline'); }, noPause), /unavailable after retry/);
  assert.equal(calls, 2);
});

test('original-window reader and progress sweep retain fail-closed contract', () => {
  const reader = readFileSync(new URL('../src/lib/rewards/missionOriginalWindow.ts', import.meta.url), 'utf8');
  const sweep = readFileSync(new URL('../src/lib/rewards/missionAutoResetSweep.ts', import.meta.url), 'utf8');
  assert.match(reader, /requireOriginalActivationFinality\(activationBlock, observedFinalizedBlock, data\.activated_at, Date\.now\(\)\)/);
  assert.match(sweep, /phase === 'progress' && error instanceof OriginalMissionFinalityPending/);
  assert.match(sweep, /Mission activation finality pending:[\s\S]*?continue;[\s\S]*?result\.failed \+= 1/);
  assert.match(sweep, /if \(phase !== 'expiry' \|\| reviewOnly/);
});
