import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {previewV2Network} from './multilevelPreviewDemand';
import {observeWalletPost} from './multilevelWalletApi';
import {linkedReferralKey} from './multilevelPreviewX';
import {readBoundAuthorPosts} from './rewardXPromotionAuthorTimeline';

type Due = {wallet:string;opened:string;offers:{token:string;post:string|null}[]};

export async function advancePreviewRound() {
  const network=previewV2Network();
  if(!network) throw new Error('DISABLED');
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_tick_v2',{p_network:network});
  if(error||!data) throw new Error('ROUND_REVIEW');
  return data;
}

export async function advancePreviewShares() {
  const network=previewV2Network();
  if(!network || process.env.VEINVITE_PREVIEW_X_WORKER_ENABLED!=='true') return 'DISABLED';
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_due_x_v2',{p_network:network});
  if(error) throw new Error('SHARE_QUEUE_REVIEW');
  if(!data) return 'IDLE';
  const due=data as Due;
  const identity=await linkedReferralKey(due.wallet,network);
  if(!identity?.author) return 'LINK_REQUIRED';
  const verify=(token:string,id:string)=>observeWalletPost(network,due.wallet,token,'https://x.com/i/status/'+id);
  let pending=false;
  for(const offer of due.offers) {
    if(offer.post && await verify(offer.token,offer.post)!=='VERIFIED') pending=true;
  }
  const missing=due.offers.filter(o=>!o.post);
  if(missing.length) {
    const timeline=await readBoundAuthorPosts(identity.author,due.opened);
    if(timeline.status!=='READY') return timeline.status;
    for(const offer of missing) {
      const link='https://veinvite.vercel.app/s/'+encodeURIComponent(identity.key)+'?xp='+offer.token;
      const match=timeline.posts.find(p=>p.author_id===identity.author && p.id && /^\d{1,32}$/.test(p.id)
        && p.entities?.urls?.some(u=>u.expanded_url===link));
      if(!match?.id || !['VERIFIED','HOLDING'].includes(await verify(offer.token,match.id))) pending=true;
    }
  }
  return pending?'PENDING':'CHECKED';
}
