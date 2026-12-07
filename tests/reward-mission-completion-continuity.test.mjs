import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { isSecurityIdentityObservationComplete as complete } from '../src/lib/sybil/v2/pipelinePrimitives.ts';

const read = path => readFileSync(path, 'utf8');
const migration = read('docs/staged-sql/mission_completion_continuity_v1.sql');
const worker = read('src/lib/rewards/missionAutoResetSweep.ts');
const sync = read('src/lib/impact/syncInvitation.ts');
const pipeline = read('src/lib/sybil/v2/pipeline.ts');
const retry = read('src/lib/rewards/missionRetryEligibility.ts');
const functions = [...migration.matchAll(/^CREATE OR REPLACE FUNCTION public\.(\w+)/gm)].map(m => m[1]);

test('the staged SQL changes only the four reviewed authorities with a drift preflight', () => {
  assert.deepEqual(functions.sort(), [
    'enforce_security_client_identity_gate',
    'guard_legacy_mission_auto_reset_promotion_v1',
    'mission_retry_assessment_is_current_v1',
    'publish_mission_retry_completion_checkpoint_v1',
  ].sort());
  assert.equal((migration.match(/MISSION_CONTINUITY_SOURCE_DRIFT:/g) || []).length, 4);
  assert.doesNotMatch(migration, /\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+public\.(reward_queue_entries|reward_payouts|reward_receipts)\b/i);
  assert.doesNotMatch(migration, /\b(?:GRANT|REVOKE)\s+(?:ALL|EXECUTE)\b/i);
});

test('a completed pending checkpoint collects evidence without assigning a legacy verdict', () => {
  const gate = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.enforce_security_client_identity_gate'), migration.indexOf('CREATE OR REPLACE FUNCTION public.guard_legacy_mission_auto_reset_promotion_v1'));
  assert.match(gate, /sybil_v2_enforcement_enabled\(\)[\s\S]*new\.sybil_status = 'NOT_CHECKED'[\s\S]*new\.reward_status = 'PENDING'[\s\S]*new\.impact_sync_complete_at is not null/);
  assert.match(migration, /UPDATE public\.invitations SET vote_completed_at=i\.vote_completed_at/);
  assert.match(migration, /old\.identity_link_evidence = v_evidence[\s\S]*then old\.identity_link_checked_at/);
  assert.match(migration, /new\.identity_link_evidence IS DISTINCT FROM old\.identity_link_evidence/);
  assert.match(pipeline, /isSecurityIdentityObservationComplete\(invitation\)/);
  assert.match(pipeline, /missionSecurityIdentity: \{[\s\S]*checkedAt: invitation\.identity_link_checked_at/);
  assert.match(migration, /missionSecurityIdentity'->>'checkedAt'\)::timestamptz=i\.identity_link_checked_at/);
});

test('retry completion uses the same funding, checkpoint, assessment and payout continuation', () => {
  const binding = worker.indexOf("'bind_mission_retry_completion_v1'");
  const checkpoint = worker.indexOf("'publish_mission_retry_completion_checkpoint_v1'");
  const continueAt = worker.indexOf('await continueCompletedRetry(network, code)');
  assert.ok(binding >= 0 && binding < checkpoint && checkpoint < continueAt);
  assert.ok(retry.indexOf('await ensureSybilV2ReadyForReward(code)') < retry.indexOf("'authorize_mission_retry_eligibility_v1'"));
  assert.ok(retry.indexOf("'authorize_mission_retry_eligibility_v1'") < retry.indexOf('await continueRewardReservationAfterEligibility(code)'));
  assert.doesNotMatch(worker, /commit_reward_reservation\(|runAutomaticRewardPayout\(/);
});

test('original completion publishes the proof watermark atomically with the verdict', () => {
  assert.match(sync, /const completionCheckpoint = completionBlock === null \? \{\} : \{[\s\S]*impact_sync_complete_at: row\.impact_sync_complete_at \?\? completionAt/);
  assert.match(sync, /\.update\(\{\s*\.\.\.completionCheckpoint,\s*status: 'COMPLETED'/);
  assert.match(sync, /\.update\(\{\s*\.\.\.completionCheckpoint,\s*status: nextStatus/);
  assert.match(sync, /if \(syncReachedBlock !== null && !completionCheckpointPersisted\)/);
  assert.match(sync, /row\.status === 'COMPLETED'\) &&\s*await twoRoundMissionPolicyReady\(\)/);
});

test('interrupted original completion is selected only by progress, not expiry', () => {
  assert.match(worker, /phase === 'progress' && flexiblePolicy &&\s*live\.status === 'COMPLETED'[\s\S]*retry\.latestAttemptNo == null[\s\S]*await reconcileOriginalUnderLease\(code, network\)/);
  assert.match(worker, /\.in\('status', phase === 'progress'\s*\? \['ACTIVATING', 'UNDER_REVIEW', 'COMPLETED'\]\s*:\s*\['ACTIVATING', 'UNDER_REVIEW'\]\)/);
  assert.match(sync, /if \(activeAttempt\) return activeAttempt;/);
});

test('observation completion requires valid current evidence and never implies a safe verdict', () => {
  const valid = {
    identity_link_status:'NO_KNOWN_LINK',
    identity_link_policy_version:'security_client_v2',
    identity_link_checked_at:'2026-12-07T11:00:00Z',
    vote_completed_at:'2026-12-07T10:34:30Z',
    identity_link_evidence:{observedClientCount:1},
  };
  assert.equal(complete(valid), true);
  // REVIEW remains a completed observation, not a passed Sybil decision.
  assert.equal(complete({...valid,identity_link_status:'REVIEW'}), true);
  for (const patch of [
    {identity_link_status:'UNKNOWN'},
    {identity_link_policy_version:null},
    {identity_link_checked_at:null},
    {identity_link_checked_at:'invalid'},
    {identity_link_checked_at:'2026-12-07T10:30:00Z'},
    {vote_completed_at:null},
    {identity_link_evidence:null},
    {identity_link_evidence:{observedClientCount:0}},
    {identity_link_evidence:{observedClientCount:[1]}},
    {identity_link_status:'OPERATOR_CLEARED'},
  ]) assert.equal(complete({...valid,...patch}), false, JSON.stringify(patch));
  assert.equal(complete({...valid,identity_link_status:'OPERATOR_CLEARED',
    identity_link_evidence:{observedClientCount:1,operatorOverride:true}}), true);
});
