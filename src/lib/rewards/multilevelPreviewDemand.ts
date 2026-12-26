import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {groupedClaims,previewClaimNetwork} from './multilevelPreviewConfig';

export function previewV2Network() {
  return groupedClaims()?previewClaimNetwork():null;
}

export async function trackPreviewVisit(wallet:string,action:'VISIT'|'JOINED'|'FULL',inviter?:string,round?:number) {
  const network=previewV2Network();
  if(!network) return null;
  try {
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_visit_v2',{
      p_network:network,p_wallet:wallet.toLowerCase(),p_action:action,
      p_inviter:inviter?.toLowerCase()??null,p_round_id:round??null,
    });
    if(!error&&Number.isSafeInteger(data)&&data>=0) return data as number;
  } catch { /* Never undo or retry an already committed invitation. */ }
  console.warn('Multilevel preview visit not recorded',action);
  return null;
}
