import 'server-only';
import {scanShares} from './multilevelShareScan';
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
  const author=identity.author;
  return scanShares(due,author,identity.key,()=>readBoundAuthorPosts(author,due.opened),verify);
}

export async function previewWorkerHealth() {
  const network=previewV2Network();
  if(!network) throw new Error('DISABLED');
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_health_v2',{p_network:network});
  if(error||!data) throw new Error('HEALTH_UNAVAILABLE');
  return data;
}
