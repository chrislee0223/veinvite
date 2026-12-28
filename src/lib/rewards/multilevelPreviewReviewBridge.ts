import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {reconcileMultilevelActiveCandidate, type ProposedMultilevelReview} from './multilevelCandidateReconciliation';
import type {MultilevelChainScan} from './multilevelChainEvidenceReader';
import {onboardingTerms} from './multilevelCutover';
import {readPreviewReferralEvidence} from './multilevelLegacyEligibilityReader';
import {reconcileMultilevelOnboardingCandidate, type ProposedNewOnboardingReview, type TrustedNewOnboarding}
  from './multilevelOnboardingReconciliation';
import type {TrustedReferralEdge} from './multilevelUplineSnapshot';

/** Read-only reviews of one chain observation. The settlement ledger stores and re-checks the result. */
export type SettlementGraph = {edges: readonly TrustedReferralEdge[]; active: ReadonlySet<string>};
export type SettlementLaunch = {firstRound: number; firstBlock: number; activatedAtMs: number};
export type SettlementReview<T> = {proposed: T; revision: number | null; firstOnboardedRound: number | null};

async function referral(chain: MultilevelChainScan) {
  // The reader refuses any network other than the ledger of this deployment.
  return readPreviewReferralEvidence({
    network: chain.network, wallet: chain.wallet, earningRoundId: chain.earningRoundId,
  });
}

/** Null when the wallet has no single completed invitation. */
export async function reviewActiveMember(input: {
  chain: MultilevelChainScan; graph: SettlementGraph; launch: SettlementLaunch;
  /** The first mission was settled by the five-level ledger. The earlier policy leaves it unpaid. */
  settledHere: boolean;
}): Promise<SettlementReview<ProposedMultilevelReview> | null> {
  const record = await referral(input.chain);
  if (!record) return null;
  const proposed = reconcileMultilevelActiveCandidate({
    firstFiveLevelRound: input.launch.firstRound, firstFiveLevelBlock: input.launch.firstBlock,
    chain: input.chain, legacy: {...record.legacy, settledHere: input.settledHere},
    referralEdges: input.graph.edges, roundActiveWallets: input.graph.active,
  });
  return {proposed, revision: record.legacy.currentAssessment?.revision ?? null,
    firstOnboardedRound: record.invitation.voteRoundId};
}

/** Null when the wallet has no single completed invitation or the mission is outside the policy. */
export async function reviewNewOnboarding(input: {
  chain: MultilevelChainScan; graph: SettlementGraph; launch: SettlementLaunch;
  /** Round of the original invitation start, which decides the policy even after a retry. */
  originalStartRound: number;
}): Promise<SettlementReview<ProposedNewOnboardingReview> | null> {
  const record = await referral(input.chain);
  if (!record) return null;
  const {legacy, invitation, originalStartMs, inviter} = record;
  const terms = onboardingTerms(input.originalStartRound, input.launch.firstRound,
    input.chain.dappRoundId, originalStartMs, input.launch.activatedAtMs);
  if (!terms || !invitation.activationBlock) return null;
  const {data:history,error:historyError}=await supabaseAdmin.rpc('multilevel_preview_mission_history_v1',{
    p_network:legacy.network,p_wallet:legacy.wallet,p_code:invitation.inviteCode,
    p_dapp_round:input.chain.dappRoundId,p_vote_round:input.chain.earningRoundId,
  });
  // The recorded history knows a restarted mission only when its third dApp came before the vote round.
  // Otherwise the start is the one the ledger listed, which the chain reader already placed in this dApp round.
  const third = invitation.appsCompletedBlock;
  const thirdInVoteRound = third !== null && third >= input.chain.voteWindow.startBlock &&
    third <= input.chain.voteWindow.endBlock;
  const restartBlock = history?.retryBlock ?? (thirdInVoteRound ? input.chain.activationBlock : null);
  if (historyError || !history || history.originalBlock!==invitation.activationBlock ||
      Date.parse(history.originalStart)!==originalStartMs ||
      !input.chain.activationBlock || input.chain.activationBlock<invitation.activationBlock ||
      input.chain.activationBlock!==(input.originalStartRound===input.chain.dappRoundId
        ? invitation.activationBlock : restartBlock)) {
    throw new Error('MULTILEVEL_ORIGINAL_ACTIVATION_MISMATCH');
  }
  const onboarding:TrustedNewOnboarding={
    inviteCode:invitation.inviteCode,network:legacy.network,
    inviteeWallet:legacy.wallet,inviterWallet:inviter,status:invitation.status??'',
    voteRoundId:invitation.voteRoundId,activationBlock:input.chain.activationBlock,
    appsCompleted:invitation.appsCompleted,voteCompleted:invitation.voteCompleted,
    vot3Converted:invitation.vot3Converted,sybilStatus:invitation.sybilStatus,
    identityLinkStatus:invitation.identityLinkStatus,currentAssessment:legacy.currentAssessment,
    hasActiveInvalidation:legacy.hasActiveInvalidation,
    hasActiveInviteeWalletRestriction:legacy.hasActiveInviteeWalletRestriction,
    hasPriorSuccessfulOnboarding:history.hasPriorSuccess,
    leaderOnly:terms==='LEADER_ONLY',
  };
  const proposed = reconcileMultilevelOnboardingCandidate({
    chain: input.chain, onboarding, referralEdges: input.graph.edges, roundActiveWallets: input.graph.active,
  });
  return {proposed, revision: legacy.currentAssessment?.revision ?? null,
    firstOnboardedRound: input.chain.earningRoundId};
}
