import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {linkedReferralKey} from './multilevelPreviewX';
import {parseXPostUrl,lookupXPromotionPost} from './rewardXPromotionXApi';
import {verifyShareContent,type WalletRound} from './multilevelSharePolicy';

async function loadWallet(network:string,wallet:string) {
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_list_wallet_v2',{p_network:network,p_wallet:wallet});
  if(error || !Array.isArray(data)) throw new Error('ROUND_READ_FAILED');
  const rows=data as WalletRound[];
  const identity=rows.some(r=>r.offers.length)?await linkedReferralKey(wallet,network):null;
  if(identity?.author) {
    for(const row of rows) for(const offer of row.offers) {
      offer.link='https://veinvite.vercel.app/s/'+encodeURIComponent(identity.key)+'?xp='+offer.token;
    }
  }
  return {rows,identity};
}

export async function walletRounds(network:string,wallet:string,oauthReady=false):Promise<WalletRound[]> {
  const {rows,identity}=await loadWallet(network,wallet);
  if(oauthReady&&identity&&!identity.author){
    for(const row of rows){
      if(row.state!=='CONFIRMED') continue;
      const offer=row.offers.find(o=>o.state==='OFFERED'&&Date.parse(o.deadline)>Date.now());
      if(!offer) continue;
      row.connectUrl='/api/rewards/x-promotion/x-connect/start?inviteCode='+encodeURIComponent('ml:'+offer.token);
      break;
    }
  }
  return rows;
}

export async function observeWalletPost(network:string,wallet:string,token:unknown,url:unknown) {
  if(typeof token!=='string'||typeof url!=='string'||url.length>2048) return 'INVALID_POST';
  const id=parseXPostUrl(url)?.postId;
  if(!id) return 'INVALID_POST';
  const batch=await prepareWalletPostChecks(network,wallet);
  return batch?batch.verify(token,id):'UNAVAILABLE';
}

// Scope the snapshot to one request. The SQL observer still locks and validates every offer.
export async function prepareWalletPostChecks(network:string,wallet:string) {
  const {rows,identity}=await loadWallet(network,wallet);
  const author=identity?.author;
  if(!identity||!author) return null;
  return {author,key:identity.key,verify:async (token:string,id:string)=>{
    if(!/^[0-9]{1,32}$/.test(id)) return 'INVALID_POST';
    const row=rows.find(r=>r.offers.some(o=>o.token===token));
    const offer=row?.offers.find(o=>o.token===token);
    const part=row?.breakdown.find(b=>b.category===offer?.category);
    if(!row||!offer?.link||!part) return 'UNAVAILABLE';
    if(offer.state==='HOLDING' && offer.checkAt && Date.parse(offer.checkAt)>Date.now()) return 'HOLDING';
    const post=await lookupXPromotionPost(id);
    if(post.status!=='FOUND') return 'RETRY';
    if(post.authorId!==author || !post.isOriginalPost || post.postId!==id) return 'INVALID_POST';
    const result=verifyShareContent({round:row.round,category:part.category,base:part.baseClaimWei,link:offer.link},
      post.text,post.expandedUrls);
    if(result==='RETRY') return result;
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_observe_v2',{
      p_network:network,p_wallet:wallet,p_token:token,p_post:id,p_created:post.createdAt,p_valid:result==='VALID',
    });
    return error?'RETRY':String(data);
  }};
}
