import 'server-only';

import { supabaseAdmin } from '@/lib/supabaseServer';
import { readMissionAttemptDisplays } from '@/lib/rewards/missionAutoResetDisplay';
import { isCurrentMissionBehaviorStale, safeError } from '@/lib/sybil/v2/pipelinePrimitives';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';

/** Advisory scheduling only. Existing eligibility, HOLD and verdict authority
 * remain with the caller and canonical assessment engine. */
export async function prioritizeMissionStageRecovery<T extends {
  invite_code: string;
  network: string | null;
}>(
  checkpoints: readonly T[],
  seen: ReadonlySet<string>,
  remainingCapacity: number,
) {
  // Batch the same validated active-attempt projection used by mission
  // display/behavior assessment; a 0/3 retry must never fall back to the
  // immutable original 3/3. Failed reads disable this stage predicate rather
  // than assuming no retry.
  const pendingCheckpoints = checkpoints.filter(
    checkpoint => !seen.has(String(checkpoint.invite_code)),
  );
  let currentAttempts: Awaited<ReturnType<typeof readMissionAttemptDisplays>> | null = null;
  try {
    currentAttempts = await readMissionAttemptDisplays(
      pendingCheckpoints.map(checkpoint => ({
        invite_code: String(checkpoint.invite_code),
        activation_network: checkpoint.network,
      })),
    );
  } catch (projectionError) {
    // Do not let an optional pre-vote stage read prevent existing eligible,
    // HOLD or identity/policy/finality recovery. Never fall back to old
    // invitation progress when a configured projection read failed.
    console.warn('Sybil mission-stage projection unavailable:', safeError(projectionError));
  }
  // Give a bounded number of genuinely stale third-app checks priority,
  // without displacing existing eligible/HOLD candidates or consuming the
  // entire remaining ordinary pre-vote batch when capacity permits.
  const priorityCodes = new Set<string>();
  if (currentAttempts !== null && pendingCheckpoints.length > 0) {
    const verifiedAttempts = currentAttempts;
    try {
      const codes = pendingCheckpoints.map(checkpoint => String(checkpoint.invite_code));
      const network = getVeBetterNetworkConfig().network;
      const [stageRows, stageAssessments] = await Promise.all([
        supabaseAdmin.from('invitations')
          .select('invite_code,apps_completed,apps_completed_at,status,reward_status')
          .eq('activation_network', network).in('invite_code', codes),
        supabaseAdmin.from('sybil_v2_referral_assessments')
          .select('invite_code,source,assessed_at,completed_checks,evidence_summary')
          .eq('network', network).in('invite_code', codes),
      ]);
      if (stageRows.error || stageAssessments.error) {
        throw new Error('Sybil mission-stage priority evidence unavailable');
      }
      const assessmentByCode = new Map((stageAssessments.data ?? []).map(row => [row.invite_code, row]));
      const stageDue = (stageRows.data ?? []).filter(row => {
        if (!['ACTIVATING', 'UNDER_REVIEW', 'COMPLETED'].includes(row.status) ||
          ['PAID', 'FORFEITED'].includes(row.reward_status)) return false;
        const prior = assessmentByCode.get(row.invite_code);
        if (prior && prior.source !== 'SYSTEM') return false;
        const summary = prior?.evidence_summary as Record<string, unknown> | null | undefined;
        return isCurrentMissionBehaviorStale({
          originalApps: row.apps_completed,
          originalCompletedAt: row.apps_completed_at,
          retry: verifiedAttempts.get(row.invite_code),
          assessedAt: prior?.assessed_at,
          completedChecks: prior?.completed_checks,
          assessedRetryAttemptNo: summary?.missionRetryAttemptNo,
        });
      });
      const priorityLimit = Math.min(4, Math.max(1, Math.floor(remainingCapacity / 2)));
      // Existing checkpoint order remains the tie-breaker.
      const dueCodes = new Set(stageDue.map(row => row.invite_code));
      for (const checkpoint of pendingCheckpoints) {
        if (priorityCodes.size >= priorityLimit) break;
        if (dueCodes.has(String(checkpoint.invite_code))) priorityCodes.add(String(checkpoint.invite_code));
      }
    } catch (priorityError) {
      // Priority is advisory: retain the original ordering on read failure.
      priorityCodes.clear();
      console.warn('Sybil mission-stage priority unavailable:', safeError(priorityError));
    }
  }
  const orderedCheckpoints = [
    ...pendingCheckpoints.filter(row => priorityCodes.has(String(row.invite_code))),
    ...pendingCheckpoints.filter(row => !priorityCodes.has(String(row.invite_code))),
  ];

  return { currentAttempts, orderedCheckpoints };
}
