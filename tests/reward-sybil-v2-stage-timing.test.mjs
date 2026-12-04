import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const pipeline = await readFile(
  'src/lib/sybil/v2/pipeline.ts',
  'utf8',
);
const primitives = await readFile(
  'src/lib/sybil/v2/pipelinePrimitives.ts',
  'utf8',
);
const syncInvitation = await readFile(
  'src/lib/impact/syncInvitation.ts',
  'utf8',
);
const monitoringMigration = await readFile(
  'supabase/migrations/20260930102000_add_sybil_stage_freshness_monitoring.sql',
  'utf8',
);

test('pre-vote referrals cannot complete CHAIN_FINALITY', () => {
  assert.match(
    primitives,
    /if \(!voteCompleted\) \{\s*return false;/u,
  );
  assert.match(
    pipeline,
    /voteCompleted:\s*invitation\.vote_completed === true/u,
  );
  assert.match(
    pipeline,
    /isFinalizedVoteCheckpoint/u,
  );
});

test('operator decisions preserve their verdict while invalid pre-vote finality is repaired', () => {
  assert.match(
    pipeline,
    /repairOperatorPreVoteFinality/u,
  );
  assert.match(
    pipeline,
    /preservedOperatorDecision:\s*true/u,
  );
  assert.match(
    pipeline,
    /check !== 'CHAIN_FINALITY'/u,
  );
  assert.match(
    pipeline,
    /p_source:\s*'OPERATOR'/u,
  );
  assert.match(
    pipeline,
    /p_expected_revision:\s*revision/u,
  );
});

test('operator CLEAR with invalid pre-vote finality is not skipped by recovery candidate selection', () => {
  assert.match(
    pipeline,
    /const operatorInvalidPreVoteFinality =/u,
  );
  assert.match(
    pipeline,
    /!operatorClearWithNewEvidence &&\s*!operatorInvalidPreVoteFinality/u,
  );
});

test('third dApp completion triggers immediate lightweight Sybil reassessment', () => {
  assert.match(
    syncInvitation,
    /const thirdAppJustCompleted =/u,
  );
  assert.match(
    syncInvitation,
    /initialAppsCompleted < 3/u,
  );
  assert.match(
    syncInvitation,
    /appsCompleted >= 3/u,
  );
  assert.match(
    syncInvitation,
    /await assessSybilV2Referral\(/u,
  );
});

test('five-minute recovery revisits stale mission identity and invalid finality states', () => {
  assert.match(
    pipeline,
    /missionProgressStale/u,
  );
  assert.match(
    pipeline,
    /identityAssessmentStale/u,
  );
  assert.match(
    pipeline,
    /vePassportRetryDue/u,
  );
  assert.match(
    pipeline,
    /invalidPreVoteFinality/u,
  );
});

test('operator monitoring records stage freshness watchdogs', () => {
  for (const code of [
    'SYBIL_V2_ACTIVATION_ASSESSMENT_STALE',
    'SYBIL_V2_THIRD_APP_REASSESSMENT_STALE',
    'SYBIL_V2_IDENTITY_REASSESSMENT_STALE',
    'SYBIL_V2_VOTE_REASSESSMENT_STALE',
    'SYBIL_V2_INVALID_PREVOTE_FINALITY',
  ]) {
    assert.match(
      monitoringMigration,
      new RegExp(code, 'u'),
    );
  }

  assert.match(
    monitoringMigration,
    /interval '5 minutes'/u,
  );
});

test('retry stage watchdog and recovery use current projection without rewriting historical evidence', async () => {
  const staged = await readFile('docs/staged-sql/sybil_current_mission_stage_freshness_v1.sql','utf8');
  assert.match(staged,/public\.read_mission_auto_reset_progress_v1/u);
  assert.match(staged,/case when retry\.progress is null then coalesce\(i\.apps_completed,0\)/u);
  assert.match(staged,/stage\.apps_completed >= 3/u);
  assert.match(staged,/stage\.apps_completed_at < v_now - interval '5 minutes'/u);
  assert.match(staged,/a\.evidence_summary->'missionRetryAttemptNo' is distinct from retry\.progress->'attemptNo'/u);
  assert.match(staged,/a\.network = i\.activation_network/u);
  assert.doesNotMatch(staged,/\b(update|delete from|insert into)\s+(public\.)?(invitations|reward_queue_entries|sybil_v2_referral_assessments)\b/iu);
  const recovery = await readFile('src/lib/sybil/v2/missionStageRecovery.ts','utf8');
  assert.match(recovery,/currentAttempts = await readMissionAttemptDisplays/u);
  assert.match(pipeline,/const missionProgressStale = currentAttempts !== null && isCurrentMissionBehaviorStale/u);
  assert.match(pipeline,/retry: currentAttempts\.get\(inviteCode\)/u);
  assert.match(pipeline,/assessedRetryAttemptNo: assessment\?\.evidence_summary\?\.missionRetryAttemptNo/u);
  assert.match(recovery,/const priorityLimit = Math\.min\(4,/u);
  assert.match(pipeline,/const candidates = prioritizeFreshHoldCandidates/u);
  assert.match(recovery,/catch \(projectionError\)/u);
  assert.match(recovery,/priorityCodes\.clear\(\)/u);
});
