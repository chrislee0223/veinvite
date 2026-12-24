import 'server-only';

import { randomUUID } from 'node:crypto';

import {
  deriveMissionAutoReset,
  type MissionAutoResetInput,
} from '@/lib/rewards/missionAutoResetPolicy';
import {
  verifyPreviousMissionVoteWindow,
  verifyPreviousMissionCompletionWindow,
  classifyPreviousMissionCompletionWindow,
} from '@/lib/rewards/missionAutoResetExpiryProof';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { missionAutoResetSchemaReady } from '@/lib/rewards/missionAutoResetRuntime';
import { recordTwoRoundResolution } from '@/lib/rewards/missionOriginalWindow';
import { OriginalMissionFinalityPending } from '@/lib/rewards/missionOriginalFinality';
import { syncInvitationEvidence, type InvitationEvidenceRow } from '@/lib/impact/syncInvitation';
import { readMissionAttemptDisplays } from '@/lib/rewards/missionAutoResetDisplay';
import { continueCompletedRetry } from '@/lib/rewards/missionRetryEligibility';
import { readMissionAutoResetChainProgress, type MissionAutoResetChainProgress } from '@/lib/rewards/missionAutoResetChainReader';
import { readFiveLevelFirstBlock, settleReturningCutover } from '@/lib/rewards/returningMissionCutover';
import {
  readVeBetterRoundWindow,
} from '@/lib/vebetter/entryEligibility';
import {
  getVeBetterNetworkConfig,
} from '@/lib/vebetter/network';

/**
 * Progress and expiry sweeps reuse the EXISTING vote-reconcile cron.
 *
 * Release gates default closed (environment + service-only DB flag). Never
 * activate until the new attempt's funding/reservation and Sybil proof are
 * independently integrated, or users could complete again without payout.
 *
 * This reconciles the original voting window BEFORE starting a reset; it
 * never calls the legacy evidence writer to clear apps_completed (which is
 * append-only), and never touches the payout/claim/Sybil state.
 */
const MAX_SELECTION = 5;
const LEASE_SECONDS = 360;
const INVITE_CODE = /^[A-HJ-NP-Z2-9]{7}$/;

type Candidate = {
  invite_code: string;
  invitee_wallet: string | null;
  status: string;
  reward_status: string;
  sybil_status: string | null;
  ineligible_at: string | null;
  eligibility_check_id: string | number | null;
  vote_completed: boolean | null;
  reward_cohort_round_id: string | number | null;
  activation_block: string | number | null;
};

type RetryRead = {
  state?: string;
  latestAttemptNo?: unknown;
  attemptRoundId?: unknown;
  originalRoundId?: unknown;
};

export type MissionSweepPhase = 'progress' | 'expiry';

type Settings = {
  enabled: boolean;
  firstAutomaticRoundId: number;
  minimumFinalityBlocks: number;
  twoRoundPolicyEnabled: boolean;
};

export type MissionResetSweep = {
  status: 'OFF' | 'DB_DISABLED' | 'CHECKED';
  selected: number;
  started: number;
  blocked: number;
  failed: number;
  failedInviteCodes: string[];
};

type MissionSweepPage = MissionResetSweep & { nextCursor: string | null };
const CANDIDATE_FIELDS = 'invite_code,invitee_wallet,status,reward_status,sybil_status,ineligible_at,eligibility_check_id,vote_completed,reward_cohort_round_id,activation_block';

function safeRound(value: unknown): number | null {
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function readSettings(value: unknown): Settings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Mission reset configuration unavailable.');
  }
  const row = value as Record<string, unknown>;
  const firstAutomaticRoundId = safeRound(row.firstAutomaticRoundId);
  const minimumFinalityBlocks = safeRound(row.minimumFinalityBlocks);
  if (typeof row.enabled !== 'boolean' ||
      firstAutomaticRoundId === null ||
      minimumFinalityBlocks === null ||
      minimumFinalityBlocks < 12 || minimumFinalityBlocks > 10000) {
    throw new Error('Mission reset configuration is invalid.');
  }
  return {
    enabled: row.enabled,
    firstAutomaticRoundId,
    minimumFinalityBlocks,
    twoRoundPolicyEnabled: row.twoRoundPolicyEnabled === true,
  };
}

async function loadRetryRead(inviteCode: string, network: string): Promise<RetryRead> {
  const { data, error } = await supabaseAdmin.rpc(
    'read_invitation_mission_retry_state_v1',
    { p_invite_code: inviteCode, p_network: network },
  );
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Retry attempt state could not be verified: ' +
      (error?.message ?? 'malformed state'));
  }
  return data as RetryRead;
}

async function lockedCandidate(inviteCode: string, network: string): Promise<Candidate | null> {
  const { data, error } = await supabaseAdmin.from('invitations')
    .select('invite_code,invitee_wallet,status,reward_status,sybil_status,ineligible_at,eligibility_check_id,vote_completed,reward_cohort_round_id,activation_block')
    .eq('invite_code', inviteCode)
    .eq('activation_network', network)
    .maybeSingle();
  if (error) throw new Error('Reset invitation could not be rechecked: ' + error.message);
  return data as Candidate | null;
}

function inputFor({
  candidate,
  retry,
  currentRoundId,
  settings,
  startBlock,
  endBlock,
  finalizedBlock,
}: {
  candidate: Candidate;
  retry: RetryRead;
  currentRoundId: number;
  settings: Settings;
  startBlock: number | null;
  endBlock: number | null;
  finalizedBlock: number | null;
}): MissionAutoResetInput {
  const latestAttemptDappRoundId = retry.latestAttemptNo === null ||
    retry.latestAttemptNo === undefined
    ? null
    : safeRound(retry.attemptRoundId);
  return {
    originalDappRoundId: safeRound(candidate.reward_cohort_round_id) ?? safeRound(retry.originalRoundId),
    latestAttemptDappRoundId,
    currentRoundId,
    firstAutomaticRoundId: settings.firstAutomaticRoundId,
    invitationStatus: candidate.status,
    rewardStatus: candidate.reward_status,
    sybilStatus: candidate.sybil_status,
    ineligibleAt: candidate.ineligible_at,
    voteCompleted: !settings.twoRoundPolicyEnabled && candidate.vote_completed === true,
    // Absence will be proved on finalized VeChain events before commit.
    voteProofPending: false,
    // Final money/Sybil constraints are rechecked under the DB row lock.
    hasDurableReservation: false,
    hasOutstandingHeldFunds: false,
    hasVerifiedEntryProof: candidate.eligibility_check_id !== null,
    targetRoundStartBlock: startBlock,
    targetRoundEndBlock: endBlock,
    finalizedBestBlock: finalizedBlock,
  };
}

async function bindCompletion(network: string, code: string, attemptNo: number) {
  const result = await supabaseAdmin.rpc('bind_mission_retry_completion_v1', {
    p_network: network, p_invite_code: code, p_attempt_no: attemptNo,
  });
  if (result.error) throw new Error('Attempt funding binding failed: ' + result.error.message);
  if (result.data?.bound === true) {
    const checkpoint = await supabaseAdmin.rpc('publish_mission_retry_completion_checkpoint_v1', {
      p_network: network, p_invite_code: code, p_attempt_no: attemptNo,
    });
    if (checkpoint.error || checkpoint.data?.published !== true) {
      throw new Error('Canonical retry checkpoint failed: ' +
        (checkpoint.error?.message ?? checkpoint.data?.reason ?? 'UNKNOWN'));
    }
    await continueCompletedRetry(network, code);
    return true;
  }
  if (result.data?.reason === 'FUNDING_NOT_FINALIZED') return false;
  throw new Error('Attempt funding binding rejected: ' + (result.data?.reason ?? 'UNKNOWN'));
}

async function reconcileOriginalUnderLease(code: string, network: string) {
  const { data, error } = await supabaseAdmin.from('invitations').select('*')
    .eq('invite_code',code).eq('activation_network',network).maybeSingle();
  if (error || !data) throw new Error('Original mission reconciliation unavailable');
  if (data.reward_status === 'PENDING' &&
      (data.status === 'ACTIVATING' ||
        (data.status === 'COMPLETED' && data.sybil_status === 'CLEAR' &&
          data.vote_completed === true && data.ineligible_at == null &&
          data.slot_released_at == null))) {
    await syncInvitationEvidence(data as InvitationEvidenceRow);
  }
}

async function handleOne(
  candidate: Candidate,
  currentRoundId: number,
  network: string,
  settings: Settings,
  phase: MissionSweepPhase,
  fiveLevelFirstBlock: number | null,
): Promise<'STARTED' | 'BLOCKED'> {
  const code = candidate.invite_code;
  // Bound original N/N+1 cannot expire; avoid its lock and proof reads here.
  const original = safeRound(candidate.reward_cohort_round_id);
  if (phase === 'expiry' && original !== null && currentRoundId <= original + 1) return 'BLOCKED';
  if (!INVITE_CODE.test(code) ||
      !candidate.invitee_wallet ||
      !/^0x[0-9a-f]{40}$/i.test(candidate.invitee_wallet)) {
    return 'BLOCKED';
  }
  const leaseName = `invite_evidence_sync:${code}`;
  const ownerToken = randomUUID();
  const lease = await supabaseAdmin.rpc('try_acquire_operator_lock', {
    p_lock_name: leaseName,
    p_owner_token: ownerToken,
    p_lease_seconds: LEASE_SECONDS,
  });
  if (lease.error) throw new Error('Mission reset lease unavailable: ' + lease.error.message);
  if (lease.data !== true) return 'BLOCKED';

  try {
    // Reload inside the same per-invite lease used by the canonical scanner.
    const live = await lockedCandidate(code, network);
    if (!live || live.invitee_wallet?.toLowerCase() !==
        candidate.invitee_wallet.toLowerCase()) {
      return 'BLOCKED';
    }
    const retry = await loadRetryRead(code, network);
    const resolvedOriginal = safeRound(live.reward_cohort_round_id) ?? safeRound(retry.originalRoundId);
    if (resolvedOriginal === null || (phase === 'expiry' && currentRoundId <= resolvedOriginal + 1)) return 'BLOCKED';
    const flexiblePolicy = settings.twoRoundPolicyEnabled;
    // Decide before any progress is recorded: a late vote must not be settled as an old mission.
    if (fiveLevelFirstBlock !== null && ['ACTIVATING','UNDER_REVIEW'].includes(live.status) &&
        await settleReturningCutover({
          code, network, firstBlock: fiveLevelFirstBlock, walletAddress: live.invitee_wallet!,
          eligibilityCheckId: live.eligibility_check_id, activationBlock: safeRound(live.activation_block),
          currentRoundId, originalRoundId: resolvedOriginal,
          latestAttemptRoundId: retry.latestAttemptNo == null ? null : safeRound(retry.attemptRoundId),
          firstAutomaticRoundId: settings.firstAutomaticRoundId, allowDappsThroughVoteRound: flexiblePolicy,
        })) return 'BLOCKED';
    // A crash between older original-mission completion and its watermark
    // must not turn a fully completed user into an unselected pending row.
    // Reuse the bounded original proof path under this same lease; never
    // send a completed or security-reviewed invitation through expiry.
    if (phase === 'progress' && flexiblePolicy &&
        live.status === 'COMPLETED' && live.reward_status === 'PENDING' &&
        live.sybil_status === 'CLEAR' && live.vote_completed === true &&
        live.ineligible_at == null && live.eligibility_check_id != null &&
        live.reward_cohort_round_id != null && retry.latestAttemptNo == null) {
      await reconcileOriginalUnderLease(code, network);
      return 'BLOCKED';
    }
    if (['COMPLETION_PROTECTED','TERMINAL',
         'LEGACY_UNBOUND_REVIEW','LEGACY_UNBOUND_EXPIRED_REVIEW',
         'FUTURE_ROUND_INVALID'].includes(retry.state ?? '')) {
      console.info('Mission reset protected state:', { inviteCode: code, reason: retry.state });
      return 'BLOCKED';
    }
    const reviewOnly = retry.state === 'SECURITY_REVIEW';
    if (reviewOnly && (retry.latestAttemptNo == null || phase === 'expiry')) return 'BLOCKED';
    // A published retry checkpoint already has vote_completed=true.
    // Resume its security/eligibility handoff after any crash or delay.
    if (live.vote_completed === true && retry.latestAttemptNo != null) {
      if (phase === 'expiry') return 'BLOCKED';
      const attempt = (await readMissionAttemptDisplays([{
        invite_code: code, activation_network: network,
      }])).get(code);
      if (attempt?.voteCompleted) await bindCompletion(network, code, attempt.attemptNo);
      return 'BLOCKED';
    }
    const preliminary = deriveMissionAutoReset(inputFor({
      candidate: live, retry, currentRoundId, settings,
      startBlock: null, endBlock: null, finalizedBlock: null,
    }));
    if (flexiblePolicy && !reviewOnly && preliminary.state === 'ORIGINAL_WINDOW') {
      if (phase === 'progress') await reconcileOriginalUnderLease(code, network);
      return 'BLOCKED';
    }
    if (!reviewOnly && (preliminary.state !== 'ROUND_PROOF_UNAVAILABLE' ||
        preliminary.targetDappRoundId === null)) {
      return 'BLOCKED';
    }

    const latestAttempt = retry.latestAttemptNo === null ||
      retry.latestAttemptNo === undefined
      ? null : safeRound(retry.attemptRoundId);
    // An active, unexpired retry is handled by the fast progress sweep.
    if (phase === 'expiry' && latestAttempt === preliminary.targetDappRoundId) return 'BLOCKED';
    let latestProof: MissionAutoResetChainProgress | null = null;
    // Reconcile the persisted attempt even if the sweep was delayed into
    // N+2. A valid historical completion always wins over expiration.
    if (latestAttempt !== null) {
      const active = (await readMissionAttemptDisplays([
        { invite_code: code, activation_network: network },
      ])).get(code);
      if (!active || active.dappRoundId !== latestAttempt) {
        throw new Error('Active attempt progress unavailable.');
      }
      // The completed mission is protected. If its funding receipt was not
      // finalized at the prior scan, refresh finality and retry the binding.
      if (active.voteCompleted && await bindCompletion(network, code, active.attemptNo)) {
        return 'BLOCKED';
      }
      const proof = await readMissionAutoResetChainProgress({
        walletAddress: live.invitee_wallet!,
        expectedNetwork: network,
        dappRoundId: active.dappRoundId,
        attemptStartBlock: active.attemptStartBlock,
        allowDappsThroughVoteRound: flexiblePolicy,
      });
      latestProof = proof;
      const recorded = await supabaseAdmin.rpc('record_mission_auto_reset_progress_v1', {
        p_network: network,
        p_invite_code: code,
        p_attempt_no: active.attemptNo,
        p_dapp_round_id: proof.dappRoundId,
        p_start_block: proof.attemptStartBlock,
        p_dapp_end_block: proof.dappRoundEndBlock,
        p_vote_start_block: proof.voteRoundStartBlock,
        p_vote_end_block: proof.voteRoundEndBlock,
        p_finalized_block: proof.finalizedThroughBlock,
        p_events: proof.events,
      });
      if (recorded.error || recorded.data?.recorded !== true) {
        throw new Error('Attempt progress persistence failed: ' +
          (recorded.error?.message ?? recorded.data?.reason ?? 'Unknown'));
      }
      if (proof.voteCompleted) {
        if (flexiblePolicy) await recordTwoRoundResolution(network, code, proof);
        await bindCompletion(network, code, active.attemptNo);
        return 'BLOCKED';
      }
      if (reviewOnly || latestAttempt === preliminary.targetDappRoundId) {
        return 'BLOCKED';
      }
    }
    // Progress may reconcile a late completion, but never resets an attempt.
    if (phase !== 'expiry' || reviewOnly || preliminary.targetDappRoundId === null) return 'BLOCKED';
    const base = latestAttempt ?? resolvedOriginal;
    if (base === null) return 'BLOCKED';
    const priorVoteRoundId = base + 1;
    if (!Number.isSafeInteger(priorVoteRoundId)) return 'BLOCKED';

    // No reset while any previous vote remains unindexed or unfinalized.
    const first = Math.max(resolvedOriginal + 2,
      settings.firstAutomaticRoundId);
    // If multiple windows elapsed after rollout, none may be silently skipped.
    // A bounded failure is reviewed rather than resetting over a possible vote.
    const rounds = [priorVoteRoundId];
    for (let round = Math.max(first, base + 2); round < preliminary.targetDappRoundId; round += 2) {
      if (round + 1 > priorVoteRoundId) rounds.push(round + 1);
      if (rounds.length > 8) return 'BLOCKED';
    }
    let absence: {roundEndBlock:number;finalizedBlock:number} | null = null;
    if (flexiblePolicy) {
      const originalRound = resolvedOriginal;
      for (const voteRoundId of rounds) {
        const roundId = voteRoundId - 1;
        const originalActivation = latestAttempt === null && roundId === originalRound;
        const start = originalActivation ? safeRound(live.activation_block)
          : latestProof?.dappRoundId === roundId ? latestProof.attemptStartBlock
          : (await readVeBetterRoundWindow({roundId})).voteStartBlock;
        if (start === null) return 'BLOCKED';
        // Same invocation, same wallet and exact round/start: reuse the full
        // proof just persisted above, but apply the SAME expiry finality margin.
        const expiry = !originalActivation && latestProof?.dappRoundId === roundId && latestProof.attemptStartBlock === start
          ? classifyPreviousMissionCompletionWindow(latestProof, settings.minimumFinalityBlocks)
          : await verifyPreviousMissionCompletionWindow({
              walletAddress: live.invitee_wallet!, expectedNetwork: network,
              dappRoundId: roundId, attemptStartBlock: start, originalActivation,
              minFinalityBlocks: settings.minimumFinalityBlocks,
            });
        if (expiry.outcome === 'VOTE_WINDOW_NOT_FINALIZED') {
          console.info('Mission reset prior window not finalized:', { inviteCode: code, roundId });
        }
        if (expiry.outcome === 'VOTE_WINDOW_NOT_FINALIZED') return 'BLOCKED';
        await recordTwoRoundResolution(network, code, expiry.proof);
        if (expiry.outcome === 'COMPLETE') {
          if (originalActivation) await reconcileOriginalUnderLease(code, network);
          // A valid completion in an unrecorded historical retry window is
          // protected for reconciliation, never replaced by a new attempt.
          return 'BLOCKED';
        }
        if (expiry.proof.voteRoundEndBlock === null) return 'BLOCKED';
        absence = {roundEndBlock:expiry.proof.voteRoundEndBlock,finalizedBlock:expiry.proof.finalizedThroughBlock};
      }
    } else {
      for (const voteRoundId of rounds) {
        const verified = await verifyPreviousMissionVoteWindow({
          walletAddress: live.invitee_wallet!, expectedNetwork: network,
          voteRoundId, minFinalityBlocks: settings.minimumFinalityBlocks,
        });
        if (verified.outcome !== 'SAFE_TO_RESET') return 'BLOCKED';
        absence = verified;
      }
    }
    if (absence === null) return 'BLOCKED';

    const targetRound = await readVeBetterRoundWindow({
      roundId: preliminary.targetDappRoundId,
    });
    if (targetRound.network !== network ||
        targetRound.currentRoundId !== currentRoundId) {
      return 'BLOCKED';
    }
    const decided = deriveMissionAutoReset(inputFor({
      candidate: live, retry, currentRoundId, settings,
      startBlock: targetRound.voteStartBlock,
      endBlock: targetRound.voteEndBlock,
      finalizedBlock: absence.finalizedBlock,
    }));
    if (decided.state !== 'START_NEW_ATTEMPT') return 'BLOCKED';

    // The database verifies all present funding, Sybil, identity, last-vote
    // and old-payout guards again under row/advisory locks. The action is
    // atomic with the INVITEE-only notification when expired progress was lost;
    // verified empty windows renew silently.
    const { data, error } = await supabaseAdmin.rpc(
      'commit_invitation_mission_auto_reset_v1',
      {
        p_invite_code: code,
        p_network: network,
        p_expected_current_round_id: currentRoundId,
        p_target_dapp_round_id: decided.targetDappRoundId,
        p_target_round_start_block: decided.eligibleDappStartBlock,
        p_target_round_end_block: decided.eligibleDappEndBlock,
        p_previous_vote_window_end_block: absence.roundEndBlock,
        p_chain_best_sealed_block: absence.finalizedBlock,
      },
    );
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Atomic mission reset commit failed: ' +
        (error?.message ?? 'malformed response'));
    }
    const result = data as Record<string, unknown>;
    if (result.started === true) return 'STARTED';
    if (result.started === false && typeof result.reason === 'string') {
      console.info('Mission reset atomic guard:', { inviteCode: code, reason: result.reason });
      return 'BLOCKED';
    }
    throw new Error('Atomic mission reset returned an unknown decision.');
  } finally {
    const { error } = await supabaseAdmin.rpc('release_operator_lock', {
      p_lock_name: leaseName,
      p_owner_token: ownerToken,
    });
    if (error) console.error('Mission reset lease release failed:', error.message);
  }
}

export async function runMissionAutoResetSweep(
  limit: number = MAX_SELECTION,
  phase: MissionSweepPhase = 'progress',
  cursor: string | null = null,
): Promise<MissionSweepPage> {
  if (!missionAutoResetSchemaReady() || process.env.VEINVITE_MISSION_AUTO_RESET_READY === 'false') {
    return { status: 'OFF', selected: 0, started: 0, blocked: 0,
      failed: 0, failedInviteCodes: [], nextCursor: cursor };
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) {
    throw new Error('Mission reset sweep batch limit is invalid.');
  }

  const config = getVeBetterNetworkConfig();
  const read = await supabaseAdmin.rpc('read_mission_auto_reset_settings_v1');
  if (read.error) throw new Error('Mission reset DB capability gate unavailable: ' +
    read.error.message);
  const settings = readSettings(read.data);
  if (!settings.enabled) {
    return { status: 'DB_DISABLED', selected: 0, started: 0, blocked: 0,
      failed: 0, failedInviteCodes: [], nextCursor: cursor };
  }

  if (cursor !== null && !INVITE_CODE.test(cursor)) throw new Error('Invalid mission sweep cursor.');
  // Keyset pagination: each phase persists its own cursor under a cadence
  // lease. Unlike time modulo/offset, delayed runs and shrinking queues do
  // not repeatedly select the same page. Wrap only after the end is reached.
  const readPage = async (after: string | null) => {
    const query = supabaseAdmin.from('invitations')
      .select(CANDIDATE_FIELDS)
      .eq('activation_network', config.network)
      .in('status', phase === 'progress'
        ? ['ACTIVATING', 'UNDER_REVIEW', 'COMPLETED']
        : ['ACTIVATING', 'UNDER_REVIEW'])
      .eq('reward_status', 'PENDING')
      .not('invitee_wallet','is',null)
      .or('reward_cohort_round_id.not.is.null,eligibility_check_id.not.is.null')
      .order('invite_code',{ ascending:true })
      .limit(limit);
    const { data, error } = await (after ? query.gt('invite_code',after) : query);
    if (error) throw new Error('Mission sweep candidate page failed: ' + error.message);
    return (data ?? []) as Candidate[];
  };
  let selected = await readPage(cursor);
  if (selected.length === 0 && cursor !== null) selected = await readPage(null);
  const result: MissionSweepPage = {
    status: 'CHECKED',
    selected: selected.length,
    started: 0,
    blocked: 0,
    failed: 0,
    failedInviteCodes: [],
    nextCursor: selected.at(-1)?.invite_code ?? null,
  };
  // No users, no chain calls.
  if (selected.length === 0) return result;
  const round = await readVeBetterRoundWindow();
  if (round.network !== config.network) throw new Error('Mission sweep current round has wrong network.');
  const fiveLevelFirstBlock = await readFiveLevelFirstBlock(config.network);
  for (const invite of selected) {
    try {
      const status = await handleOne(
        invite, round.currentRoundId, config.network, settings, phase, fiveLevelFirstBlock,
      );
      if (status === 'STARTED') result.started += 1;
      else result.blocked += 1;
    } catch (error) {
      // A recent original activation awaiting finality cannot safely advance.
      // Leave it unchanged and revisit via the existing rotating progress sweep.
      // Expiry and all real/persistent proof errors still fail closed.
      if (phase === 'progress' && error instanceof OriginalMissionFinalityPending) {
        result.blocked += 1;
        console.info('Mission activation finality pending:', {
          inviteCode: invite.invite_code,
          activationBlock: error.activationBlock,
          finalizedBlock: error.finalizedBlock,
          activationAgeMs: error.ageMs,
        });
        continue;
      }
      result.failed += 1;
      result.failedInviteCodes.push(invite.invite_code);
      console.error('Mission reset candidate proof failed:', {
        inviteCode: invite.invite_code,
        message: error instanceof Error ? error.message : 'UNKNOWN',
      });
    }
  }
  return result;
}

