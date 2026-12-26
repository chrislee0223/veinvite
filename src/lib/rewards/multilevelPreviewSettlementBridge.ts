import 'server-only';
import {prepareSettlementUpload} from './multilevelSettlementUpload';
import {previewClaimNetwork,type LedgerNetwork} from './multilevelPreviewConfig';

import {supabaseAdmin} from '@/lib/supabaseServer';
import {
  buildMultilevelSettlementManifest,
} from '@/lib/rewards/multilevelSettlementManifest';
import type { MultilevelRoundInput } from '@/lib/rewards/multilevelRewardPolicy';

// Seals reviewed results in the ledger of this deployment. Has no signer and moves no token.
function assertLedgerNetwork(network:string):void {
  if(!network || previewClaimNetwork()!==network) throw new Error('MULTILEVEL_SETTLEMENT_WRONG_LEDGER');
}

export async function rehearseMultilevelSettlement(input:{
  network:LedgerNetwork;
  roundId:number;
  reviewedEventCount:number;
}):Promise<{
  result:'REHEARSAL_SEALED_NO_PAYOUT'|'ALREADY_REHEARSED_NO_PAYOUT';
  entitlementCount:number;
  grossEntitlementsWei:string;
  generalReturnNextWei:string;
}> {
  assertLedgerNetwork(input.network);
  if (!Number.isSafeInteger(input.roundId) || input.roundId<2 ||
      !Number.isSafeInteger(input.reviewedEventCount) || input.reviewedEventCount<0) {
    throw new Error('MULTILEVEL_INVALID_REVIEW_SCOPE');
  }
  const snapshot=await supabaseAdmin.rpc('multilevel_preview_round_input_v1',{
    p_network:input.network,p_round_id:input.roundId,
  });
  const round=snapshot.data as MultilevelRoundInput|null;
  if (snapshot.error || !round || round.roundId!==input.roundId ||
      round.onboardingEvents.length+round.activeEvents.length!==input.reviewedEventCount) {
    throw new Error('MULTILEVEL_INCOMPLETE_REVIEW_SNAPSHOT');
  }
  const manifest=buildMultilevelSettlementManifest(round);
  const upload=prepareSettlementUpload(manifest);
  const scope={p_network:input.network,p_round_id:input.roundId};
  if(upload) {
    for (const part of upload) {
      const staged=await supabaseAdmin.rpc('multilevel_preview_stage_v2',{...scope,...part});
      if(staged.error || staged.data!=='STAGED') throw new Error('MULTILEVEL_STAGE_FAILED');
    }
  }
  const {data,error}=upload
    ? await supabaseAdmin.rpc('multilevel_preview_seal_v2',{
        ...scope,p_digest:upload[0].p_digest,p_count:upload.length,
      })
    : await supabaseAdmin.rpc('multilevel_preview_rehearse_settlement_v1',{...scope,p_manifest:manifest});
  if(error) {
    // Fails closed. No automatic retries, to avoid accidental conflict replay.
    throw new Error('MULTILEVEL_REHEARSAL_FAILED:'+error.code);
  }
  if(data!=='REHEARSAL_SEALED_NO_PAYOUT' &&
     data!=='ALREADY_REHEARSED_NO_PAYOUT') {
    throw new Error('MULTILEVEL_REHEARSAL_UNEXPECTED_RESPONSE');
  }
  return {
    result:data,
    entitlementCount:manifest.entitlements.length,
    grossEntitlementsWei:manifest.grossEntitlementsWei,
    generalReturnNextWei:manifest.generalReturnNextWei,
  };
}
