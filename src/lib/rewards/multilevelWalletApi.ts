import {offsetAnswer} from './offsetReadState';
import 'server-only';
import {createHash} from 'node:crypto';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {enforceRateLimits} from '@/lib/rateLimitServer';
import {linkedReferralKey} from './multilevelPreviewX';
import {loadConnectionlessState,connectionlessShareAction} from './multilevelConnectionlessState';
import type {ConnectionlessShareMode,ConnectionlessState} from './multilevelConnectionlessPolicy';
import {parseXPostUrl,lookupXPromotionPost,groupedAuthorVisibility} from './rewardXPromotionXApi';
import {isShareLink,shareCard,shareLink,shareOpen,verifyShareContent,type WalletRound} from './multilevelSharePolicy';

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
  const connectionless=identity&&rows.some(r=>r.offers.length)?await loadConnectionlessState(network,wallet):
    {mode:'off' as ConnectionlessShareMode,states:new Map<string,ConnectionlessState>()};
  if(identity&&(identity.author||connectionless.mode!=='off')) {
    for(const row of rows) for(const offer of row.offers) {
      offer.link=shareLink(identity.key,offer.token,shareCard(row));
      if(!identity.author&&connectionless.mode!=='off'&&offer.state==='OFFERED'){
        const state=connectionless.states.get(offer.token);
        offer.connectionless={mode:connectionless.mode,checked:state?.checked??false,submitted:!!state?.submitted,rejected:state?.rejected??false};
      }
    }
  }
  return {rows,identity,registered,connectionless};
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

/** What later rewards are still reduced by. An unavailable read does not change the claim. */
export async function openOffset(wallet:string):Promise<string|null> {
  try {
    const {data,error}=await supabaseAdmin.rpc('read_sybil_reward_debt',{p_wallet:wallet}).abortSignal(AbortSignal.timeout(8000));
    if(error&&error.code!=='PGRST202') console.error('Reward offset could not be read:',error.message);
    return offsetAnswer(data,error);
  } catch {
    return null;
  }
}

export async function observeWalletPost(network:string,wallet:string,token:unknown,url:unknown) {
  if(typeof token!=='string'||!token||token.length>64) return 'INVALID_POST';
  const id=typeof url==='string'&&url.length<=2048?parseXPostUrl(url)?.postId:undefined;
  if(url!==undefined&&!id) return 'INVALID_POST';
  const batch=await prepareWalletPostChecks(network,wallet);
  if(!batch) return 'UNAVAILABLE';
  if(batch.author) return batch.verify(token,id);
  if(batch.mode==='off'||!id) return 'UNAVAILABLE';
  const limited=await enforceRateLimits([{scope:'multilevel_connectionless_post_submission',subject:wallet.toLowerCase(),
    limit:5,windowSeconds:86400}]);
  if(limited) return limited.status===429?'RATE_LIMITED':'RETRY';
  const stored=await batch.submit(token,id);
  return stored==='REGISTERED'?batch.verify(token,id):stored;
}

// Scope the snapshot to one request. The SQL observer still locks and validates every offer.
export async function prepareWalletPostChecks(network:string,wallet:string,scan?:string) {
  const {rows,identity,registered,connectionless}=await loadWallet(network,wallet);
  if(!identity) return null;
  const author=identity.author, {mode,states}=connectionless;
  const bindingFor=(id:string|undefined)=>createHash('sha256').update(JSON.stringify([network,wallet,id??null,identity.key])).digest('hex');
  const profiles=new Map<string,ReturnType<typeof groupedAuthorVisibility>>();
  function visibility(id=author??''){
    if(!profiles.has(id)) profiles.set(id,groupedAuthorVisibility(id));
    return profiles.get(id)!;
  }
  async function observe(token:string,kind:'PUBLIC'|'EDITED'|'PRIVATE'|'ABSENT'|'UNLINKED'|'CANDIDATE',id?:string,created?:string,observedAuthor=author){
    const scoped=!!states.get(token)?.author||(!author&&(mode!=='off'||!!states.get(token)?.mode));
    if(scoped&&kind!=='ABSENT'&&kind!=='UNLINKED'){
      return connectionlessShareAction(network,wallet,token,kind,scan,id,observedAuthor,created,
        observedAuthor?bindingFor(observedAuthor):undefined);
    }
    const binding=bindingFor(author);
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_share_check_v2',{
      p_network:network,p_wallet:wallet,p_token:token,p_binding:binding,p_kind:kind,
      p_post:id??null,p_created:created??null,p_scan:scan??null,
    });
    return error?'RETRY':String(data);
  }
  async function absent(token:string){
    if(!scan||registered.has(token)) return 'RETRY';
    const effectiveMode=mode==='off'?states.get(token)?.mode??'off':mode;
    if(!author) return effectiveMode==='off'?observe(token,'UNLINKED'):
      connectionlessShareAction(network,wallet,token,effectiveMode==='paste'?'EMPTY_PASTE':'EMPTY_SEARCH',scan);
    return await visibility()==='PUBLIC'?observe(token,'ABSENT'):'RETRY';
  }
  return {author,key:identity.key,mode,states,absent,
    submit:(token:string,id:string)=>connectionlessShareAction(network,wallet,token,mode==='search'?'SUBMIT_SEARCH':'SUBMIT',undefined,id),
    verify:async (token:string,requested?:string)=>{
    const row=rows.find(r=>r.offers.some(o=>o.token===token));
    const offer=row?.offers.find(o=>o.token===token);
    const state=states.get(token);
    const held=registered.get(token);
    const scoped=!!state?.author||(!author&&(mode!=='off'||!!state?.mode));
    if((!author&&!scoped)||!row||!offer) return 'UNAVAILABLE';
    const link=shareLink(identity.key,offer.token,shareCard(row));
    const expectedAuthor=held?state?.author??author:author;
    const id=offer.state==='HOLDING'?held?.id:requested;
    if(!id||!/^\d{1,32}$/.test(id)||requested!==undefined&&requested!==id) return 'INVALID_POST';
    const due=Date.parse(offer.checkAt??'');
    if(held){
      if(!Number.isFinite(due)) return 'UNAVAILABLE';
      if(!scan&&due>Date.now()) return 'HOLDING';
    }
    const reject=async()=>{
      if(scoped&&!held) return connectionlessShareAction(network,wallet,token,'REJECT',scan,id);
      return 'INVALID_POST';
    };
    const retry=async()=>{
      if(!held) await observe(token,'CANDIDATE',scoped?id:undefined,undefined,expectedAuthor);
      return 'RETRY';
    };
    const post=await lookupXPromotionPost(id,true);
    if(post.status!=='FOUND'){
      if(scan&&held?.posted&&due>Date.now()&&(post.status==='NOT_FOUND'||post.httpStatus===403)&&
        await visibility(expectedAuthor??'')==='PRIVATE') return observe(token,'PRIVATE',id,held.posted,expectedAuthor);
      if(scoped&&!held&&post.status==='NOT_FOUND') return reject();
      return retry();
    }
    if((expectedAuthor&&post.authorId!==expectedAuthor)||!post.isOriginalPost||post.postId!==id) return reject();
    const postAuthor=expectedAuthor??post.authorId;
    if(!expectedAuthor&&!post.expandedUrls.some(url=>isShareLink(url,link))){
      if(typeof post.text!=='string'||(post.text.match(/https?:\/\/\S+/gi)??[]).length!==post.expandedUrls.length)
        return retry();
      return reject();
    }
    if(post.protectedAuthor!==false){
      if(!held&&!expectedAuthor&&post.protectedAuthor===true) return reject();
      if(held?.posted&&scan&&post.protectedAuthor===true&&due>Date.now())
        return observe(token,'PRIVATE',id,held.posted,postAuthor);
      return retry();
    }
    // A revision has its own ID. Bind the reward to the original publication time
    // and check each linked edition, even when a later edit restored the content.
    const editions=post.editions;
    if(!editions?.length||held&&editions[0]!==held.id) return retry();
    if(!held&&!expectedAuthor&&(editions.length!==1||editions[0]!==id)) return reject();
    const facts={round:row.round,base:row.base,link};
    let published:string|undefined;
    let last=-1;
    for(const version of editions){
      const entry=version===id?post:await lookupXPromotionPost(version,true);
      if(entry.status!=='FOUND'||entry.authorId!==postAuthor||entry.protectedAuthor!==false||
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
        if(!held) return reject();
        // Only a complete revision for this binding can establish a content violation.
        if(!scan||Date.now()>=due||!fullLinks) return 'RETRY';
        return observe(token,'EDITED',held.id,published,postAuthor);
      }
    }
    if(!published||held?.posted&&Date.parse(held.posted)!==Date.parse(published)) return retry();
    const outcome=await observe(token,'PUBLIC',editions[0],published,postAuthor);
    return outcome==='INVALID_POST'?reject():outcome==='RETRY'&&scoped&&!held?retry():outcome;
  }};
}
