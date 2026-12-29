import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {readVeBetterRoundWindow} from '@/lib/vebetter/entryEligibility';
import {readFinalizedThroughBlock, readMultilevelChainEvidence} from './multilevelChainEvidenceReader';
import {checkMissionEvidence} from './multilevelEvidenceWindow';
import {ledgerWorkerEnabled} from './multilevelPreviewConfig';
import {previewV2Network} from './multilevelPreviewDemand';
import {fingerprintMultilevelChainObservation, stableMultilevelChainObservation} from './multilevelPreviewEvidenceSnapshot';
import {reviewActiveMember, reviewNewOnboarding, type SettlementGraph, type SettlementLaunch}
  from './multilevelPreviewReviewBridge';
import {rehearseMultilevelSettlement} from './multilevelPreviewSettlementBridge';
import {classifyRejection, runSettlement, type ItemResult, type SettleItem, type SettleTicket}
  from './multilevelSettlementRun';
import type {TrustedReferralEdge} from './multilevelUplineSnapshot';

const BLOCK_MS = 10_000;
const MAX_ROUNDS_BACK = 30;
type Window = Awaited<ReturnType<typeof readVeBetterRoundWindow>>;

async function rpc(name: string, args: Record<string, unknown>) {
  const {data, error} = await supabaseAdmin.rpc(name, args);
  if (error) throw new Error(`Settlement ledger unavailable: ${name} ${error.code}`);
  return data;
}

/**
 * People who voted in the round while their invitation itself is under review. The database lists only
 * recorded and running missions, so sealing now would drop their reward even if the review clears them.
 */
async function heldForReview(network: string, round: number) {
  const {count, error} = await supabaseAdmin.from('invitations').select('id', {count: 'exact', head: true})
    .eq('activation_network', network).eq('status', 'UNDER_REVIEW')
    .eq('vote_completed', true).eq('vote_round_id', round);
  if (error || count === null) throw new Error('Settlement review read failed');
  return count;
}

function closesOf(window: Window) {
  // While a round runs, count from the current block so slow blocks move the estimate back.
  return window.status === 'COMPLETED' ? window.roundEndAt
    : new Date(Date.now() + Math.max(0, window.voteEndBlock - window.bestBlock) * BLOCK_MS).toISOString();
}

/** Registers each new round as soon as the chain has started it. */
export async function advanceRoundWindows() {
  const network = previewV2Network();
  if (!network) return 'DISABLED';
  const state = await rpc('multilevel_preview_windows_due_v2', {p_network: network}) as
    {next: number; last: number | null; due: boolean} | null;
  if (!state) return 'LAUNCH_REQUIRED';
  if (!state.due) return 'CURRENT';
  const current = await readVeBetterRoundWindow();
  if (current.network !== network) throw new Error('ROUND_NETWORK_MISMATCH');
  const from = state.last ?? state.next;
  if (current.currentRoundId - from > MAX_ROUNDS_BACK) throw new Error('ROUND_GAP_TOO_LARGE');
  let result = 'WAITING';
  for (let round = from; round <= current.currentRoundId; round++) {
    const window = round === current.roundId ? current : await readVeBetterRoundWindow({roundId: round});
    if (window.network !== network || window.roundId !== round) throw new Error('ROUND_NETWORK_MISMATCH');
    if (window.status === 'UPCOMING') break;
    result = String(await rpc('multilevel_preview_window_v2', {
      p_network: network, p_round: round, p_opens: window.roundStartAt, p_closes: closesOf(window),
    }));
  }
  return result;
}

function windowReader() {
  const known = new Map<number, Promise<Window>>();
  return (roundId: number) => {
    const cached = known.get(roundId) ?? readVeBetterRoundWindow({roundId});
    known.set(roundId, cached);
    return cached;
  };
}

/** A wallet counts as active only for what it did from the first five-level block on. */
async function checkActivity(wallet: string, round: number, launch: SettlementLaunch): Promise<ItemResult> {
  // Round 1 only satisfies the reader's ordering rule. Membership is reviewed separately.
  const chain = await readMultilevelChainEvidence({wallet, kind: 'ACTIVE', earningRoundId: round, firstOnboardedRoundId: 1});
  const verdict = checkMissionEvidence({
    kind: 'ACTIVE', earningRoundId: round, dappWindow: chain.dappWindow, voteWindow: chain.voteWindow,
    member: {wallet, firstOnboardedRoundId: 1,
      rewardedDapps: chain.rewardedDapps.filter(p => p.blockNumber >= launch.firstBlock),
      votes: chain.votes.filter(p => p.blockNumber >= launch.firstBlock)},
  });
  if (!verdict.eligible) return {state: 'EXCLUDED', reason: verdict.reason};
  return {state: 'DONE', fingerprint: fingerprintMultilevelChainObservation(chain)};
}

export async function advanceSettlement() {
  const network = previewV2Network();
  if (!network || !ledgerWorkerEnabled('SETTLEMENT')) return {phase: 'DISABLED'};
  const windowOf = windowReader();
  const scope = (ticket: SettleTicket) => ({p_network: network, p_round: ticket.round, p_lease: ticket.lease});

  async function originalRound(block: number, before: number) {
    for (let round = before; round > Math.max(0, before - MAX_ROUNDS_BACK); round--) {
      const window = await windowOf(round);
      if (block >= window.voteStartBlock) {
        if (block > window.voteEndBlock) break;
        return round;
      }
    }
    return null;
  }

  async function checkEvent(ticket: SettleTicket, item: SettleItem, graph: SettlementGraph,
    launch: SettlementLaunch): Promise<ItemResult> {
    const round = ticket.round!;
    if (item.kind === 'ONBOARDING') {
      if (!item.block || !item.originalBlock) return {state: 'REVIEW', reason: 'MISSION_START_UNKNOWN'};
      const chain = await readMultilevelChainEvidence({wallet: item.wallet, kind: 'ONBOARDING',
        earningRoundId: round, firstOnboardedRoundId: round, activationBlock: item.block});
      if (item.status !== 'COMPLETED') {
        // The chain is final. A finished mission that is not recorded yet must not lose its reward.
        if (!chain.verdict.eligible) return {state: 'EXCLUDED', reason: chain.verdict.reason};
        return {state: item.attempts >= 3 ? 'REVIEW' : 'RETRY', reason: 'MISSION_RECORD_PENDING'};
      }
      const originalStartRound = await originalRound(item.originalBlock, round - 1);
      const review = originalStartRound === null ? null
        : await reviewNewOnboarding({chain, graph, launch, originalStartRound});
      return outcome(chain, review);
    }
    const first = await rpcFirstRound(item.wallet);
    if (first === null || first >= round) return {state: 'EXCLUDED', reason: 'LEGACY_ONBOARDING_NOT_OLDER_THAN_ROUND'};
    const chain = await readMultilevelChainEvidence({wallet: item.wallet, kind: 'ACTIVE',
      earningRoundId: round, firstOnboardedRoundId: first});
    return outcome(chain, await reviewActiveMember({chain, graph, launch, settledHere: item.settled}));
  }

  async function rpcFirstRound(wallet: string): Promise<number | null> {
    const {data, error} = await supabaseAdmin.from('invitations').select('vote_round_id')
      .eq('activation_network', network).eq('invitee_wallet', wallet).eq('status', 'COMPLETED')
      .order('vote_round_id', {ascending: true}).limit(1).maybeSingle();
    if (error) throw new Error('Settlement invitation read failed');
    return Number.isSafeInteger(data?.vote_round_id) ? data!.vote_round_id as number : null;
  }

  function outcome(chain: Parameters<typeof fingerprintMultilevelChainObservation>[0],
    review: {proposed: {structurallyEligible: boolean; rejectionReasons: string[]};
      revision: number | null; firstOnboardedRound: number | null} | null): ItemResult {
    if (!review) return {state: 'REVIEW', reason: 'INVITATION_AMBIGUOUS_OR_OUTSIDE_POLICY'};
    if (!review.proposed.structurallyEligible) return classifyRejection(review.proposed.rejectionReasons);
    if (review.revision === null || review.firstOnboardedRound === null) return {state: 'REVIEW', reason: 'REVISION_UNKNOWN'};
    return {state: 'DONE', fingerprint: fingerprintMultilevelChainObservation(chain), revision: review.revision,
      observation: stableMultilevelChainObservation(chain),
      packet: {firstOnboardedRound: review.firstOnboardedRound, review: review.proposed}};
  }

  return runSettlement({
    take: async () => {
      const status = await rpc('multilevel_preview_settle_status_v2', {p_network: network}) as {phase: string; round?: number};
      if (status.phase !== 'OPEN' || !status.round) return {phase: 'IDLE'};
      if (await heldForReview(network, status.round)) return {phase: 'WAITING', round: status.round};
      const own = await windowOf(status.round);
      // Until the round's last block is final every check would fail, and each failure waits longer to retry.
      if (own.status !== 'COMPLETED' || await readFinalizedThroughBlock() < own.voteEndBlock) {
        return {phase: 'WAITING', round: status.round};
      }
      const before = await windowOf(status.round - 1);
      if (before.network !== network) throw new Error('ROUND_NETWORK_MISMATCH');
      return await rpc('multilevel_preview_settle_take_v2', {p_network: network, p_round: status.round,
        p_from: before.voteStartBlock, p_to: before.voteEndBlock}) as SettleTicket;
    },
    review: async ticket => {
      const launch = {firstRound: ticket.firstRound!, firstBlock: ticket.firstBlock!,
        activatedAtMs: Date.parse(ticket.activated!)};
      if (ticket.stage === 'ACTIVITY') return item => checkActivity(item.wallet, ticket.round!, launch);
      const raw = await rpc('multilevel_preview_settle_graph_v2', {p_network: network, p_round: ticket.round}) as
        {edges: TrustedReferralEdge[]; active: string[]};
      const graph = {edges: raw.edges, active: new Set(raw.active)};
      return item => checkEvent(ticket, item, graph, launch);
    },
    record: (ticket, item, result) => rpc('multilevel_preview_settle_result_v2', {...scope(ticket),
      p_wallet: item.wallet, p_kind: item.kind, p_state: result.state, p_reason: result.reason ?? null,
      p_fingerprint: result.fingerprint ?? null, p_revision: result.revision ?? null,
      p_observation: result.observation ?? null, p_packet: result.packet ?? null}).then(() => undefined),
    promote: ticket => rpc('multilevel_preview_settle_promote_v2', scope(ticket)) as Promise<{phase: string; events?: number}>,
    seal: (round, events) => rehearseMultilevelSettlement({network, roundId: round, reviewedEventCount: events}),
    release: ticket => rpc('multilevel_preview_settle_release_v2', scope(ticket)).then(() => undefined),
  });
}

export async function settlementStatus() {
  const network = previewV2Network();
  if (!network) throw new Error('DISABLED');
  const state = await rpc('multilevel_preview_settle_status_v2', {p_network: network}) as Record<string, unknown>;
  if (state.phase !== 'OPEN' || typeof state.round !== 'number') return state;
  return {...state, review: Number(state.review ?? 0) + await heldForReview(network, state.round)};
}
