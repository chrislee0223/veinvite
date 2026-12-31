import 'server-only';
import {scanShares} from './multilevelShareScan';
import {scanConnectionlessOffer} from './multilevelConnectionlessPolicy';
import {readOfferTokenSearch} from './multilevelConnectionlessSearch';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {ledgerWorkerEnabled} from './multilevelPreviewConfig';
import {previewV2Network} from './multilevelPreviewDemand';
import {prepareWalletPostChecks} from './multilevelWalletApi';
import {readBoundAuthorPosts} from './rewardXPromotionAuthorTimeline';

type Due = {scan:string;wallet:string;opened:string;offers:{token:string;post:string|null}[]};

export async function advancePreviewRound() {
  const network=previewV2Network();
  if(!network) throw new Error('DISABLED');
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_tick_v2',{p_network:network});
  if(error||!data) throw new Error('ROUND_REVIEW');
  return data;
}

// Read-only projection for the network and rankings. Never part of a money transaction.
export async function advancePreviewFacts() {
  const network=previewV2Network();
  if(!network) throw new Error('DISABLED');
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_facts_v2',{p_network:network});
  if(error||typeof data!=='string') throw new Error('FACTS_REVIEW');
  return data;
}

export async function advancePreviewShares() {
  const network=previewV2Network();
  if(!network || !ledgerWorkerEnabled('X')) return 'DISABLED';
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_due_x_v2',{p_network:network});
  if(error) throw new Error('SHARE_QUEUE_REVIEW');
  if(!data) return 'IDLE';
  const due=data as Due;
  if(!due.scan) throw new Error('SHARE_QUEUE_REVIEW');
  const batch=await prepareWalletPostChecks(network,due.wallet,due.scan);
  if(!batch) return 'LINK_REQUIRED';
  const {author,key,verify,absent,mode,states}=batch;
  if(!author){
    const outcomes=[];
    for(const offer of due.offers){
      const state=states.get(offer.token);
      if(offer.post&&state?.author){
        outcomes.push(await verify(offer.token,offer.post));
        continue;
      }
      const effectiveMode=mode==='off'?(state?.mode??'off'):mode;
      if(effectiveMode==='off'){
        outcomes.push(Date.now()<Date.parse(due.opened)+25*3600000?'LINK_REQUIRED':
          offer.post?'RETRY':await absent(offer.token));
        continue;
      }
      outcomes.push(await scanConnectionlessOffer(effectiveMode,offer.token,due.opened,offer.post,state?.submitted??null,
        ()=>readOfferTokenSearch(offer.token,due.opened),verify,()=>absent(offer.token),async()=>{
          const {data,error}=await supabaseAdmin.rpc('multilevel_preview_share_searched_v2',
            {p_network:network,p_scan:due.scan,p_tokens:[offer.token]});
          return !error&&data===1;
        },Date.now(),state?.candidate??null));
    }
    if(outcomes.every(status=>status==='LINK_REQUIRED')) return 'LINK_REQUIRED';
    return outcomes.every(status=>status==='VERIFIED'||status==='RETURNED'||status==='HOLDING')?'CHECKED':'PENDING';
  }
  // If this record fails, the next search only comes sooner.
  const searched=async(tokens:string[])=>{await supabaseAdmin.rpc('multilevel_preview_share_searched_v2',
    {p_network:network,p_scan:due.scan,p_tokens:tokens});};
  return scanShares(due,author,key,()=>readBoundAuthorPosts(author,due.opened,true),verify,absent,searched);
}

export async function previewWorkerHealth() {
  const network=previewV2Network();
  if(!network) throw new Error('DISABLED');
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_health_v2',{p_network:network});
  if(error||!data) throw new Error('HEALTH_UNAVAILABLE');
  return data;
}

export async function recordPreviewAlarms(codes:string[]) {
  const network=previewV2Network();
  if(!network) throw new Error('DISABLED');
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_alarm_v2',{p_network:network,p_codes:codes});
  if(error||!Array.isArray(data?.raised)||!Array.isArray(data?.resolved)) throw new Error('ALARM_LEDGER_FAILED');
  if(data.raised.length) {
    console.warn('VeInvite preview worker alerts',data.raised);
    // Only newly raised, allow-listed codes. Loaded on demand; most runs have none.
    const {notifyOperator}=await import('@/lib/monitoring/operatorAlert');
    await notifyOperator(data.raised);
  }
  if(data.resolved.length) console.info('VeInvite preview worker recovered',data.resolved);
}
