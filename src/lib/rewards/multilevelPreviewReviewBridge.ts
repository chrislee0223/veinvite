import {onboardingTerms} from './multilevelCutover.ts';
import 'server-only';
import {isExactMultilevelPreviewNetwork} from '@/lib/rewards/multilevelPreviewNetworkInvariant';

import { supabaseAdmin } from '@/lib/supabaseServer';
import {
  reconcileMultilevelActiveCandidate,
  type ProposedMultilevelReview,
} from '@/lib/rewards/multilevelCandidateReconciliation';
import {
  fingerprintMultilevelChainObservation,
} from '@/lib/rewards/multilevelPreviewEvidenceSnapshot';
import type { MultilevelChainScan } from '@/lib/rewards/multilevelChainEvidenceReader';
import { readPreviewReferralEvidence } from './multilevelLegacyEligibilityReader';
import { readVeBetterRoundWindow } from '@/lib/vebetter/entryEligibility';
import type { TrustedReferralEdge } from '@/lib/rewards/multilevelUplineSnapshot';
import {reconcileMultilevelOnboardingCandidate,
  type TrustedNewOnboarding,
  type ProposedNewOnboardingReview} from '@/lib/rewards/multilevelOnboardingReconciliation';

const PREVIEW_URL='https://bpppslplhmppxzvdkwxs.supabase.co';

/**
 * Not invoked by any deployed route, cron, or claim.
 * This saves ONLY an immutable human-review packet for a pre-existing
 * testnet preview chain observation. NO financial entitlement possible.
 */
function guardPreview(network:string) {
  if(process.env.VERCEL_ENV!=='preview' ||
    process.env.NEXT_PUBLIC_SUPABASE_URL!==PREVIEW_URL ||
    process.env.VEINVITE_MULTILEVEL_PREVIEW_REVIEW_ENABLED!=='true' ||
    !isExactMultilevelPreviewNetwork(network,process.env.VECHAIN_NETWORK)) {
    throw new Error('MULTILEVEL_REVIEW_BRIDGE_PREVIEW_ONLY');
  }
}

async function currentReferral(chain:MultilevelChainScan) {
  guardPreview(chain?.network);
  if (chain.network==='mainnet') throw new Error('MULTILEVEL_PREVIEW_ONLY');
  const record=await readPreviewReferralEvidence({
    network:chain.network,wallet:chain.wallet,earningRoundId:chain.earningRoundId,
  });
  if (!record) throw new Error('MULTILEVEL_MISSING_OR_AMBIGUOUS_INVITATION');
  return record;
}

export async function recordMultilevelPreviewReview(input:{
  firstFiveLevelRound:number|null;
  firstFiveLevelBlock:number|null;
  chain:MultilevelChainScan;
  /** Canonical historical graph edges, independent of user-supplied UI data. */
  referralEdges:readonly TrustedReferralEdge[];
  /** Independently chain-observed qualified active participants for this round. */
  roundActiveWallets:ReadonlySet<string>;
  /** Must equal the earlier private candidate chain observation hash. */
  scanFingerprint:string;
}):Promise<{
  status:'REVIEW_PACKET_STORED_NONPAYABLE' |
    'ALREADY_REVIEWED_NONPAYABLE' | 'STRUCTURALLY_REJECTED_NO_WRITE';
  proposed:ProposedMultilevelReview;
}> {
  const {legacy}=await currentReferral(input.chain);
  const proposed=reconcileMultilevelActiveCandidate({...input,legacy});
  if(!proposed.structurallyEligible) {
    return {status:'STRUCTURALLY_REJECTED_NO_WRITE',proposed};
  }
  // The exact bytes of the independent already-staged chain observation
  // must match this review request. A submitted browser fingerprint is
  // never sufficient to create a payable event.
  if(input.scanFingerprint!==fingerprintMultilevelChainObservation(input.chain)) {
    throw new Error('MULTILEVEL_REVIEW_CHAIN_PROOF_HASH_MISMATCH');
  }
  const {data,error}=await supabaseAdmin.rpc(
    'multilevel_preview_record_review_packet_v1',{
      p_network:proposed.network,
      p_round_id:proposed.roundId,
      p_wallet:proposed.wallet,
      p_source_scan_fingerprint:input.scanFingerprint,
      p_evidence_fingerprint:proposed.evidenceFingerprint,
      p_packet:proposed,
    },
  );
  if(error) throw new Error('MULTILEVEL_REVIEW_PACKET_WRITE_REJECTED:'+error.code);
  if(data!=='REVIEW_PACKET_STORED_NONPAYABLE' &&
     data!=='ALREADY_REVIEWED_NONPAYABLE') {
    throw new Error('MULTILEVEL_REVIEW_UNKNOWN_DB_RESPONSE');
  }
  return {status:data,proposed};
}

/** New onboarding review: same private nonpayable RPC, no new public API. */
export async function recordMultilevelPreviewOnboardingReview(input:{
  chain:MultilevelChainScan;
  originalStartRound:number|null;
  firstFiveLevelRound:number|null;
  activatedAtMs:number|null;
  referralEdges:readonly TrustedReferralEdge[];
  roundActiveWallets:ReadonlySet<string>;
  scanFingerprint:string;
}):Promise<{
  status:'REVIEW_PACKET_STORED_NONPAYABLE'|
    'ALREADY_REVIEWED_NONPAYABLE'|'STRUCTURALLY_REJECTED_NO_WRITE';
  proposed:ProposedNewOnboardingReview;
}> {
  const {legacy,invitation,originalStartMs,inviter}=await currentReferral(input.chain);
  const terms=onboardingTerms(input.originalStartRound, input.firstFiveLevelRound,
    input.chain.dappRoundId, originalStartMs, input.activatedAtMs);
  if (!terms || !input.originalStartRound) {
    throw new Error('MULTILEVEL_ORIGINAL_MISSION_OUTSIDE_CUTOVER');
  }
  // A retry has its own entry block. Only the original invitation establishes
  // the reward policy, even when the successful attempt started much later.
  const original=await readVeBetterRoundWindow({roundId:input.originalStartRound});
  const {data:history,error:historyError}=await supabaseAdmin.rpc('multilevel_preview_mission_history_v1',{
    p_network:legacy.network,p_wallet:legacy.wallet,p_code:invitation.inviteCode,
    p_dapp_round:input.chain.dappRoundId,p_vote_round:input.chain.earningRoundId,
  });
  if (historyError || !history || history.originalBlock!==invitation.activationBlock ||
      Date.parse(history.originalStart)!==originalStartMs ||
      original.network!==legacy.network || original.roundId!==input.originalStartRound ||
      !invitation.activationBlock ||
      invitation.activationBlock<original.voteStartBlock ||
      invitation.activationBlock>original.voteEndBlock ||
      !input.chain.activationBlock || input.chain.activationBlock<invitation.activationBlock ||
      input.chain.activationBlock!==(input.originalStartRound===input.chain.dappRoundId
        ? invitation.activationBlock : history.retryBlock)) {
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
  const proposed=reconcileMultilevelOnboardingCandidate({...input,onboarding});
  if(!proposed.structurallyEligible){
    return {status:'STRUCTURALLY_REJECTED_NO_WRITE',proposed};
  }
  if(input.scanFingerprint!==fingerprintMultilevelChainObservation(input.chain)){
    throw new Error('MULTILEVEL_NEW_REVIEW_CHAIN_HASH_MISMATCH');
  }
  const {data,error}=await supabaseAdmin.rpc(
    'multilevel_preview_record_review_packet_v1',{
      p_network:proposed.network,
      p_round_id:proposed.roundId,
      p_wallet:proposed.wallet,
      p_source_scan_fingerprint:input.scanFingerprint,
      p_evidence_fingerprint:proposed.evidenceFingerprint,
      p_packet:proposed,
    },
  );
  if(error)throw new Error('MULTILEVEL_NEW_REVIEW_WRITE_REJECTED:'+error.code);
  if(data!=='REVIEW_PACKET_STORED_NONPAYABLE' &&
    data!=='ALREADY_REVIEWED_NONPAYABLE'){
    throw new Error('MULTILEVEL_NEW_REVIEW_UNKNOWN_DB_RESPONSE');
  }
  return {status:data,proposed};
}
