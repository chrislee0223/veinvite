import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {linkedReferralKey} from './multilevelPreviewX';
import {parseXPostUrl,lookupXPromotionPost} from './rewardXPromotionXApi';
import {verifyShareContent,type WalletRound} from './multilevelSharePolicy';

async function loadWallet(network:string,wallet:string) {
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_list_wallet_v2',{p_network:network,p_wallet:wallet});
  if(error || !Array.isArray(data)) throw new Error('ROUND_READ_FAILED');
  // Keep provider IDs server-side. Only the registered post may be checked again.
  const registered=new Map<string,string>();
  const rows=(data as WalletRound[]).map(row=>({...row,offers:row.offers.map(raw=>{
    const {registeredPost,...offer}=raw as typeof raw & {registeredPost?:string|null};
    if(offer.state==='HOLDING'&&typeof registeredPost==='string') registered.set(offer.token,registeredPost);
    return offer;
  })}));
  const identity=rows.some(r=>r.offers.length)?await linkedReferralKey(wallet,network):null;
  if(identity?.author) {
    for(const row of rows) for(const offer of row.offers) {
      offer.link='https://veinvite.vercel.app/s/'+encodeURIComponent(identity.key)+'?xp='+offer.token;
    }
  }
  return {rows,identity,registered};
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
  if(typeof token!=='string'||!token||token.length>64) return 'INVALID_POST';
  const id=typeof url==='string'&&url.length<=2048?parseXPostUrl(url)?.postId:undefined;
  if(url!==undefined&&!id) return 'INVALID_POST';
  const batch=await prepareWalletPostChecks(network,wallet);
  return batch?batch.verify(token,id):'UNAVAILABLE';
}

// Scope the snapshot to one request. The SQL observer still locks and validates every offer.
export async function prepareWalletPostChecks(network:string,wallet:string) {
  const {rows,identity,registered}=await loadWallet(network,wallet);
  const author=identity?.author;
  if(!identity||!author) return null;
  return {author,key:identity.key,verify:async (token:string,requested?:string)=>{
    const row=rows.find(r=>r.offers.some(o=>o.token===token));
    const offer=row?.offers.find(o=>o.token===token);
    const part=row?.breakdown.find(b=>b.category===offer?.category);
    if(!row||!offer?.link||!part) return 'UNAVAILABLE';
    const id=offer.state==='HOLDING'?registered.get(token):requested;
    if(!id||!/^[0-9]{1,32}$/.test(id)||requested!==undefined&&requested!==id) return 'INVALID_POST';
    if(offer.state==='HOLDING'){
      const due=Date.parse(offer.checkAt??'');
      if(!Number.isFinite(due)) return 'UNAVAILABLE';
      if(due>Date.now()) return 'HOLDING';
    }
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
