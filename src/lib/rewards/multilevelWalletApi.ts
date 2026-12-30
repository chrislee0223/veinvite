import 'server-only';
import {createHash} from 'node:crypto';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {linkedReferralKey} from './multilevelPreviewX';
import {parseXPostUrl,lookupXPromotionPost,groupedAuthorVisibility} from './rewardXPromotionXApi';
import {isShareLink,shareLink,shareOpen,verifyShareContent,type WalletRound} from './multilevelSharePolicy';

async function loadWallet(network:string,wallet:string) {
  const {data,error}=await supabaseAdmin.rpc('multilevel_preview_list_wallet_v2',{p_network:network,p_wallet:wallet});
  if(error || !Array.isArray(data)) throw new Error('ROUND_READ_FAILED');
  // Keep provider IDs server-side. Only the registered post may be checked again.
  const registered=new Map<string,{id:string;posted?:string}>();
  const rows=(data as WalletRound[]).map(row=>({...row,offers:row.offers.map(raw=>{
    const {registeredPost,posted,...offer}=raw as typeof raw & {registeredPost?:string|null;posted?:string};
    if(offer.state==='HOLDING'&&typeof registeredPost==='string') registered.set(offer.token,{id:registeredPost,posted});
    return offer;
  })}));
  const identity=rows.some(r=>r.offers.length)?await linkedReferralKey(wallet,network):null;
  if(identity?.author) {
    for(const row of rows) for(const offer of row.offers) {
      offer.link=shareLink(identity.key,offer.token,offer.category);
    }
  }
  return {rows,identity,registered};
}

export async function walletRounds(network:string,wallet:string,oauthReady=false):Promise<WalletRound[]> {
  const {rows,identity}=await loadWallet(network,wallet);
  if(oauthReady&&identity&&!identity.author){
    for(const row of rows){
      if(!shareOpen(row)) continue;
      const offer=row.offers.find(o=>o.state==='OFFERED'&&Date.parse(o.deadline)>Date.now());
      if(!offer) continue;
      row.connectUrl='/api/rewards/x-promotion/x-connect/start?inviteCode='+encodeURIComponent('ml:'+offer.token);
      break;
    }
  }
  return rows;
}

/** What later rewards are still reduced by. Zero until the database file has been run. The claim never waits for it. */
export async function openOffset(wallet:string):Promise<string> {
  const {data,error}=await supabaseAdmin.rpc('read_sybil_reward_debt',{p_wallet:wallet});
  if(error&&error.code!=='PGRST202') console.error('Reward offset could not be read:',error.message);
  const wei=error?undefined:data?.outstandingWei;
  return typeof wei==='string'&&/^\d{1,78}$/.test(wei)?wei:'0';
}

export async function observeWalletPost(network:string,wallet:string,token:unknown,url:unknown) {
  if(typeof token!=='string'||!token||token.length>64) return 'INVALID_POST';
  const id=typeof url==='string'&&url.length<=2048?parseXPostUrl(url)?.postId:undefined;
  if(url!==undefined&&!id) return 'INVALID_POST';
  const batch=await prepareWalletPostChecks(network,wallet);
  return batch?.author?batch.verify(token,id):'UNAVAILABLE';
}

// Scope the snapshot to one request. The SQL observer still locks and validates every offer.
export async function prepareWalletPostChecks(network:string,wallet:string,scan?:string) {
  const {rows,identity,registered}=await loadWallet(network,wallet);
  if(!identity) return null;
  const author=identity.author;
  const binding=createHash('sha256').update(JSON.stringify([network,wallet,author??null,identity.key])).digest('hex');
  let profile:ReturnType<typeof groupedAuthorVisibility>|undefined;
  const visibility=()=>profile??=groupedAuthorVisibility(author??'');
  async function observe(token:string,kind:'PUBLIC'|'EDITED'|'PRIVATE'|'ABSENT'|'UNLINKED'|'CANDIDATE',id?:string,created?:string){
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_share_check_v2',{
      p_network:network,p_wallet:wallet,p_token:token,p_binding:binding,p_kind:kind,
      p_post:id??null,p_created:created??null,p_scan:scan??null,
    });
    return error?'RETRY':String(data);
  }
  async function absent(token:string){
    if(!scan||registered.has(token)) return 'RETRY';
    if(!author) return observe(token,'UNLINKED');
    return await visibility()==='PUBLIC'?observe(token,'ABSENT'):'RETRY';
  }
  return {author,key:identity.key,absent,verify:async (token:string,requested?:string)=>{
    const row=rows.find(r=>r.offers.some(o=>o.token===token));
    const offer=row?.offers.find(o=>o.token===token);
    const part=row?.breakdown.find(b=>b.category===offer?.category);
    if(!author||!row||!offer?.link||!part) return 'UNAVAILABLE';
    const held=registered.get(token);
    const id=offer.state==='HOLDING'?held?.id:requested;
    if(!id||!/^\d{1,32}$/.test(id)||requested!==undefined&&requested!==id) return 'INVALID_POST';
    const due=Date.parse(offer.checkAt??'');
    if(held){
      if(!Number.isFinite(due)) return 'UNAVAILABLE';
      if(!scan&&due>Date.now()) return 'HOLDING';
    }
    // A failed lookup after discovering a candidate must not later become an automatic absence.
    const retry=async()=>{
      if(!held) await observe(token,'CANDIDATE');
      return 'RETRY';
    };
    const post=await lookupXPromotionPost(id,true);
    if(post.status!=='FOUND'){
      if(scan&&held?.posted&&due>Date.now()&&(post.status==='NOT_FOUND'||post.httpStatus===403)&&
        await visibility()==='PRIVATE') return observe(token,'PRIVATE',id,held.posted);
      return retry();
    }
    if(post.authorId!==author||!post.isOriginalPost||post.postId!==id) return 'INVALID_POST';
    if(post.protectedAuthor!==false){
      if(held?.posted&&scan&&post.protectedAuthor===true&&due>Date.now())
        return observe(token,'PRIVATE',id,held.posted);
      return retry();
    }
    // A revision has its own ID. Bind the reward to the original publication time
    // and check each linked edition, even when a later edit restored the content.
    const editions=post.editions;
    if(!editions?.length||held&&editions[0]!==held.id) return retry();
    const facts={round:row.round,category:part.category,base:part.baseClaimWei,link:offer.link};
    let published:string|undefined;
    let last=-1;
    for(const version of editions){
      const entry=version===id?post:await lookupXPromotionPost(version,true);
      if(entry.status!=='FOUND'||entry.authorId!==author||entry.protectedAuthor!==false||
        !entry.isOriginalPost||entry.editions?.[0]!==editions[0]||Date.parse(entry.createdAt)<last) return retry();
      published??=entry.createdAt;
      last=Date.parse(entry.createdAt);
      if(last>=Date.parse(published)+86400000) break;
      const result=verifyShareContent(facts,entry.text,entry.expandedUrls);
      const fullLinks=typeof entry.text==='string'&&
        (entry.text.match(/https?:\/\/\S+/gi)??[]).length===entry.expandedUrls.length;
      const removedLink=!!held&&version!==held.id&&fullLinks&&!entry.expandedUrls.some(url=>isShareLink(url,facts.link));
      if(result==='RETRY'&&!removedLink) return retry();
      if(result==='MISMATCH'||removedLink){
        if(!held) return 'INVALID_POST';
        // Only a complete revision for this binding can establish a content violation.
        if(!scan||Date.now()>=due||!fullLinks) return 'RETRY';
        return observe(token,'EDITED',held.id,published);
      }
    }
    if(!published||held?.posted&&Date.parse(held.posted)!==Date.parse(published)) return retry();
    return observe(token,'PUBLIC',editions[0],published);
  }};
}
