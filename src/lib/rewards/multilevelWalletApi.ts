import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {linkedReferralKey} from './multilevelPreviewX';
import {parseXPostUrl,lookupXPromotionPost} from './rewardXPromotionXApi';
import {verifyShareContent,type WalletRound} from './multilevelSharePolicy';

export async function walletRounds(network:string,wallet:string):Promise<WalletRound[]> {
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_list_wallet_v2',{p_network:network,p_wallet:wallet});
  if(error || !Array.isArray(data)) throw new Error('ROUND_READ_FAILED');
  const rows=data as WalletRound[];
  if(rows.some(r=>r.offers.length)) {
    const identity=await linkedReferralKey(wallet,network);
    for(const row of rows) for(const offer of row.offers) {
      if(identity?.author) offer.link='https://veinvite.vercel.app/s/'+encodeURIComponent(identity.key)+'?xp='+offer.token;
    }
  }
  return rows;
}

export async function observeWalletPost(network:string,wallet:string,token:unknown,url:unknown) {
  if(typeof token!=='string'||typeof url!=='string'||url.length>2048) return 'INVALID_POST';
  const id=parseXPostUrl(url)?.postId;
  if(!id) return 'INVALID_POST';
  const rows=await walletRounds(network,wallet);
  const row=rows.find(r=>r.offers.some(o=>o.token===token));
  const offer=row?.offers.find(o=>o.token===token);
  const part=row?.breakdown.find(b=>b.category===offer?.category);
  if(!row||!offer?.link||!part) return 'UNAVAILABLE';
  const identity=await linkedReferralKey(wallet,network);
  if(!identity?.author) return 'UNAVAILABLE';
  const post=await lookupXPromotionPost(id);
  if(post.status!=='FOUND') return 'RETRY';
  if(post.authorId!==identity.author || !post.isOriginalPost || post.postId!==id) return 'INVALID_POST';
  const result=verifyShareContent({round:row.round,category:part.category,base:part.baseClaimWei,link:offer.link},
    post.text,post.expandedUrls);
  if(result==='RETRY') return result;
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_observe_v2',{
    p_network:network,p_wallet:wallet,p_token:token,p_post:id,p_created:post.createdAt,p_valid:result==='VALID',
  });
  return error?'RETRY':String(data);
}
