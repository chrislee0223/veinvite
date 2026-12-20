import 'server-only';
import type {WalletRound} from './multilevelSharePolicy';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {findVeInvitePromotionUrl, lookupXPromotionPost, parseXPostUrl} from './rewardXPromotionXApi';
import {previewClaimNetwork} from './multilevelPreviewConfig';
import {getVeBetterNetworkConfig} from '@/lib/vebetter/network';

export async function previewConnectOffer(wallet:string,reference:string) {
  const network=previewClaimNetwork();
  if (!network || network!==getVeBetterNetworkConfig().network) return {data:null,error:null};
  if(process.env.VEINVITE_PREVIEW_WALLET_ROUNDS_V2==='true'){
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_list_wallet_v2',{p_network:network,p_wallet:wallet});
    if(error||!Array.isArray(data)||!reference.startsWith('ml:')) return {data:null,error};
    const token=reference.slice(3);
    for(const row of data as WalletRound[]){
      if(row.state!=='CONFIRMED') continue;
      const offer=row.offers.find(o=>o.token===token && o.state==='OFFERED' && Date.parse(o.deadline)>Date.now());
      if(offer) return {data:{recipient_wallet:wallet,policy_version:'multilevel-v1',post_deadline_at:offer.deadline},error:null};
    }
    return {data:null,error:null};
  }
  return supabaseAdmin.rpc('multilevel_preview_x_connect_v1',{
    p_network:network,p_wallet:wallet,p_token:reference.slice(3),
  });
}

export async function linkedReferralKey(wallet:string, network:string) {
  if (network!==previewClaimNetwork()) return null;
  const [proof,link]=await Promise.all([
    supabaseAdmin.from('reward_x_promotion_oauth_proofs').select('x_author_id')
      .eq('network',network).eq('recipient_wallet',wallet).eq('proof_method','OAUTH2_PKCE').maybeSingle(),
    supabaseAdmin.from('referral_links').select('referral_key')
      .eq('inviter_wallet',wallet).eq('status','ACTIVE').maybeSingle(),
  ]);
  if (proof.error || link.error || !link.data?.referral_key) return null;
  return {author:proof.data?.x_author_id as string|undefined, key:link.data.referral_key as string};
}

export async function checkPreviewXPost(wallet:string, key:string, url:unknown) {
  const network=previewClaimNetwork();
  if (!network) return 'UNAVAILABLE';
  const args={p_network:network,p_wallet:wallet,p_key:key};
  const {data:offer,error}=await supabaseAdmin.rpc('multilevel_preview_x_offer_v1',args);
  if (error || !offer) return 'UNAVAILABLE';
  if (offer.state==='VERIFIED') return 'ALREADY_RECORDED';
  if (offer.state==='OFFERED' && offer.expired) return 'EXPIRED';
  if (offer.state==='HOLDING' && !offer.due) return 'HOLDING';
  if (!['OFFERED','HOLDING'].includes(offer.state)) return 'UNAVAILABLE';
  const postId=offer.state==='HOLDING' ? offer.post :
    typeof url==='string' && url.length<=2048 ? parseXPostUrl(url)?.postId : null;
  if (!postId) return 'INVALID_POST';
  const identity=await linkedReferralKey(wallet,network);
  if (!identity?.author) return 'LINK_REQUIRED';
  const post=await lookupXPromotionPost(postId);
  if (post.status==='RETRY') return 'RETRY';
  if (post.status!=='FOUND' || !post.isOriginalPost || post.authorId!==identity.author) return 'INVALID_POST';
  const shared=findVeInvitePromotionUrl(post.expandedUrls,offer.token);
  if (!shared || new URL(shared).pathname.replace(/\/$/,'')!=='/s/'+identity.key) return 'INVALID_POST';
  const result=await supabaseAdmin.rpc('multilevel_preview_record_x_v1',{
    ...args,p_token:offer.token,p_post:post.postId,p_author:post.authorId,p_created:post.createdAt,
  });
  if (result.error?.code==='23505') return 'INVALID_POST';
  if (result.error) return 'RETRY';
  return result.data as string;
}
