import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {connectionlessShareMode,type ConnectionlessState,type ConnectionlessShareMode} from './multilevelConnectionlessPolicy';

export async function loadConnectionlessState(network:string,wallet:string):Promise<{
  mode:ConnectionlessShareMode;states:Map<string,ConnectionlessState>;
}> {
  const off={mode:'off' as const,states:new Map<string,ConnectionlessState>()};
  const mode=connectionlessShareMode(process.env.VEINVITE_X_SHARE_WITHOUT_CONNECTION);
  // Off prevents new participation, not reading the authors of existing holds.
  try {
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_connectionless_state_v1',{p_network:network,p_wallet:wallet});
    if(error||data?.version!==2||!Array.isArray(data.offers)) return off;
    const states=new Map<string,ConnectionlessState>();
    for(const offer of data.offers){
      if(typeof offer.token!=='string'||(offer.author!==null&&typeof offer.author!=='string')||
        (offer.submitted!==null&&typeof offer.submitted!=='string')||
        (offer.candidate!==null&&typeof offer.candidate!=='string')||typeof offer.rejected!=='boolean'||
        (offer.mode!==null&&offer.mode!=='paste'&&offer.mode!=='search')||typeof offer.checked!=='boolean') return off;
      states.set(offer.token,offer);
    }
    return {mode,states};
  } catch {return off;}
}

export async function connectionlessShareAction(network:string,wallet:string,token:string,
  kind:'SUBMIT'|'SUBMIT_SEARCH'|'CANDIDATE'|'REJECT'|'PUBLIC'|'PRIVATE'|'EDITED'|'EMPTY_PASTE'|'EMPTY_SEARCH',
  scan?:string,post?:string,author?:string,created?:string,binding?:string):Promise<string> {
  try {
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_connectionless_check_v1',{
      p_network:network,p_wallet:wallet,p_token:token,p_kind:kind,p_scan:scan??null,
      p_post:post??null,p_author:author??null,p_created:created??null,p_binding:binding??null,
    });
    return error?'RETRY':String(data);
  } catch {return 'RETRY';}
}
