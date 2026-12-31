import {registerHooks} from 'node:module';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {connectionlessShareMode,parseTokenSearch,scanConnectionlessOffer} from '../src/lib/rewards/multilevelConnectionlessPolicy.ts';
import {shareCopy,shareLink} from '../src/lib/rewards/multilevelSharePolicy.ts';

const token='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',wallet='0x'+'2'.repeat(40),key='abcdefghijklmnop';
const originalFetch=globalThis.fetch;
const savedMode=process.env.VEINVITE_X_SHARE_WITHOUT_CONNECTION;
const savedBearer=process.env.X_API_BEARER_TOKEN;
process.env.X_API_BEARER_TOKEN='fixture-only';
let f;
const services={
 'server-only':'',
 '@/lib/supabaseServer':'export const supabaseAdmin={rpc:(...args)=>globalThis.connectionlessFixture.db.rpc(...args)}',
 '@/lib/rateLimitServer':'export const enforceRateLimits=async(checks)=>globalThis.connectionlessFixture.limit(checks)',
 './multilevelPreviewX':'export const linkedReferralKey=async()=>({key:"abcdefghijklmnop",author:globalThis.connectionlessFixture.author})',
 './multilevelPreviewConfig':'export const ledgerWorkerEnabled=()=>true',
 './multilevelPreviewDemand':'export const previewV2Network=()=>"testnet"',
 './rewardXPromotionAuthorTimeline':'export const readBoundAuthorPosts=async()=>({status:"READY",posts:[],completeWindow:true,truncated:false})',
 './rewardXPromotionApiBudget':'export const reserveXApiReadBudget=async(kind)=>globalThis.connectionlessFixture.reserve(kind)',
 '@/lib/rewards/rewardXPromotionApiBudget':'export const reserveXApiReadBudget=async(kind)=>globalThis.connectionlessFixture.reserve(kind)',
};
const hooks=registerHooks({resolve(id,ctx,next){
 if(Object.hasOwn(services,id)) return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(services[id])};
 if(id.startsWith('./')&&!id.endsWith('.ts')&&ctx.parentURL?.includes('/lib/rewards/')) return next(id+'.ts',ctx);
 return next(id,ctx);
}});
const {walletRounds,observeWalletPost}=await import('../src/lib/rewards/multilevelWalletApi.ts');
const {advancePreviewShares}=await import('../src/lib/rewards/multilevelPreviewWorker.ts');
const {readOfferTokenSearch}=await import('../src/lib/rewards/multilevelConnectionlessSearch.ts');

function setup(mode,options={}){
  if(mode===undefined) delete process.env.VEINVITE_X_SHARE_WITHOUT_CONNECTION;
  else process.env.VEINVITE_X_SHARE_WITHOUT_CONNECTION=mode;
  const opened=new Date(Date.now()-(options.closed?26:14)*3600000).toISOString();
  const posted=new Date(Date.parse(opened)+3600000).toISOString();
  const offer={category:'round',token,amount:'1',deadline:new Date(Date.parse(opened)+86400000).toISOString(),checkAt:null,state:'OFFERED'};
  const row={round:130,base:'1000000000000000000',state:'CONFIRMED',offers:[offer],breakdown:[{category:'leader',baseClaimWei:'1000000000000000000'}]};
  const postText=shareCopy(row,shareLink(key,token,'leader'));
  f={opened,posted,offer,row,postText,author:options.author,missing:options.missing,calls:[],reads:[],budget:true,
    submitted:null,candidate:null,rejected:false,savedMode:null,fixed:null,checked:false,verdict:'HOLDING',searchResponse:{meta:{result_count:0}},
    limitCalls:0,limitUnavailable:false,
    limit(checks){this.calls.push(['limit',checks]);this.limitCalls++;return this.limitUnavailable?{status:503}:this.limitCalls>5?{status:429}:null;},
    post:{id:'101',author_id:'42',created_at:posted,text:postText,entities:{urls:[{expanded_url:shareLink(key,token)}]},
      edit_history_tweet_ids:['101']},reserve(kind){this.calls.push(['budget',kind]);return this.budget;},
    db:{async rpc(name,args){
      f.calls.push([name,args]);
      if(name==='multilevel_preview_list_wallet_v2') return {data:[f.row]};
      if(name==='multilevel_preview_due_x_v2') return {data:{wallet,opened:f.opened,scan:'fixture-scan',offers:[{token,post:f.offer.registeredPost??null}]}};
      if(name==='multilevel_preview_connectionless_state_v1') return f.missing?{error:{code:'PGRST202'}}:
        {data:{version:2,offers:[{token,author:f.fixed,submitted:f.submitted,candidate:f.candidate,rejected:f.rejected,mode:f.savedMode,checked:f.checked}]}};
      if(name==='multilevel_preview_share_searched_v2') return {data:1};
      if(name==='multilevel_preview_share_check_v2') return {data:f.verdict};
      if(name==='multilevel_preview_connectionless_check_v1'){
        if(['SUBMIT','SUBMIT_SEARCH'].includes(args.p_kind)){
          if(Date.now()>=Date.parse(f.offer.deadline)+3600000)return {data:'WINDOW_CLOSED'};
          f.submitted=args.p_post;f.rejected=false;f.savedMode=args.p_kind==='SUBMIT_SEARCH'?'search':'paste';return {data:'REGISTERED'};
        }
        if(args.p_kind==='CANDIDATE'){
          if(f.submitted!==args.p_post){f.candidate??=args.p_post;f.savedMode='search';}
          return {data:'RETRY'};
        }
        if(args.p_kind==='REJECT'){
          if(f.submitted===args.p_post){f.submitted=null;f.rejected=true;}
          if(f.candidate===args.p_post) f.candidate=null;
          return {data:'INVALID_POST'};
        }
        if(args.p_kind==='PUBLIC'){
          if(Date.parse(args.p_created)<Date.parse(f.opened)||Date.parse(args.p_created)>Date.parse(f.offer.deadline)) return {data:'INVALID_POST'};
          if(f.verdict==='HOLDING'){f.fixed=args.p_author;Object.assign(f.offer,{state:'HOLDING',registeredPost:args.p_post,posted:args.p_created,checkAt:new Date(Date.parse(args.p_created)+86400000).toISOString()});}
          return {data:f.verdict};
        }
        return {data:'RETRY'};
      }
      throw Error('Unexpected RPC '+name);
    }}};
  globalThis.connectionlessFixture=f;
  globalThis.fetch=async raw=>{
    const url=new URL(raw);f.reads.push(url);
    if(url.pathname==='/2/tweets/search/recent') return f.searchStatus?new Response(null,{status:f.searchStatus}):Response.json(f.searchResponse);
    if(url.pathname.startsWith('/2/tweets/')){
      if(f.lookupStatus) return new Response(null,{status:f.lookupStatus});
      return Response.json({data:f.post,includes:{users:[{id:f.post.author_id,protected:f.private??false}]}});
    }
    throw Error('Unexpected fetch '+url.pathname);
  };
  return f;
}
const submit=()=>observeWalletPost('testnet',wallet,token,'https://x.com/user/status/101');
const actions=()=>f.calls.filter(([name])=>name==='multilevel_preview_connectionless_check_v1').map(([,args])=>args);
after(()=>{
 hooks.deregister();globalThis.fetch=originalFetch;delete globalThis.connectionlessFixture;
 if(savedMode===undefined) delete process.env.VEINVITE_X_SHARE_WITHOUT_CONNECTION;else process.env.VEINVITE_X_SHARE_WITHOUT_CONNECTION=savedMode;
 if(savedBearer===undefined) delete process.env.X_API_BEARER_TOKEN;else process.env.X_API_BEARER_TOKEN=savedBearer;
});

test('off, unknown mode and missing staged RPC preserve the old wallet and expiry path',async()=>{
 for(const [mode,missing] of [[undefined,false],['off',false],['bad',false],['paste',true],['search',true]]){
  setup(mode,{missing});
  const [row]=await walletRounds('testnet',wallet,true);
  assert.equal(row.offers[0].link,undefined);
  assert.equal(row.offers[0].connectionless,undefined);
  assert.ok(row.connectUrl);
  assert.equal(await submit(),'UNAVAILABLE');
  f.opened=new Date(Date.now()-26*3600000).toISOString();
  f.offer.deadline=new Date(Date.parse(f.opened)+86400000).toISOString();
  assert.equal((await walletRounds('testnet',wallet,true))[0].connectUrl,undefined);
  await advancePreviewShares();
  assert.equal(f.calls.filter(([name])=>name==='multilevel_preview_share_check_v2').at(-1)[1].p_kind,'UNLINKED');
  assert.deepEqual(actions(),[]);
  assert.equal(f.reads.length,0);
  assert.ok(f.calls.some(([name])=>name==='multilevel_preview_connectionless_state_v1'));
 }
 assert.equal(connectionlessShareMode('PASTE'),'off');
});

test('paste registers before reading a post, rechecks the same offer author even after a different OAuth connection',async()=>{
 setup('paste');
 const [row]=await walletRounds('testnet',wallet,true);
 assert.ok(row.offers[0].link.includes(token));
 assert.deepEqual(row.offers[0].connectionless,{mode:'paste',checked:false,submitted:false,rejected:false});
 assert.equal(await submit(),'HOLDING');
 assert.deepEqual(actions().map(a=>a.p_kind),['SUBMIT','PUBLIC']);
 assert.ok(f.calls.findIndex(c=>c[0]==='budget')>f.calls.findIndex(c=>c[1]?.p_kind==='SUBMIT'));
 assert.equal(actions()[1].p_author,'42');
 const binding=actions()[1].p_binding;
 f.author='52';f.verdict='VERIFIED';
 f.offer.checkAt=new Date(Date.now()-1000).toISOString();
 assert.equal(await advancePreviewShares(),'CHECKED');
 assert.equal(actions().at(-1).p_author,'42');
 assert.equal(actions().at(-1).p_binding,binding);
 assert.equal(actions().at(-1).p_kind,'PUBLIC');
 assert.equal((await walletRounds('testnet',wallet,true))[0].offers[0].connectionless,undefined);
});

test('wrong link, reply, repost, quote, private, edited or late post cannot become a hold',async()=>{
 for(const fault of ['token','reply','retweet','quote','private','edit','late']){
  setup('paste');
  if(fault==='token') f.post.entities.urls=[{expanded_url:shareLink(key,'different')}];
  if(['reply','retweet','quote'].includes(fault)) f.post.referenced_tweets=[{id:'99',type:fault==='reply'?'replied_to':fault==='retweet'?'retweeted':'quoted'}];
  if(fault==='private') f.private=true;
  if(fault==='edit') f.post.edit_history_tweet_ids=['100','101'];
  if(fault==='late') f.post.created_at=new Date(Date.parse(f.offer.deadline)+1000).toISOString();
  assert.equal(await submit(),'INVALID_POST',fault);
  assert.equal(f.offer.state,'OFFERED');
  assert.equal(f.submitted,null,fault);
 }
});

test('linked account retains original RPC and ignores a different author',async()=>{
 setup('search',{author:'42'});
 assert.equal((await walletRounds('testnet',wallet,true))[0].offers[0].connectionless,undefined);
 f.post.author_id='52';assert.equal(await submit(),'INVALID_POST');
 f.post.author_id='42';assert.equal(await submit(),'HOLDING');
 assert.equal(actions().length,0);
 assert.equal(f.calls.filter(([name])=>name==='multilevel_preview_share_check_v2').at(-1)[1].p_kind,'PUBLIC');
});

test('search reserves budget, looks up rather than trusting search candidates, and only complete empty reads count',async()=>{
 setup('search',{closed:true});
 f.budget=false;
 await advancePreviewShares();
 assert.equal(f.reads.length,0);
 assert.deepEqual(actions(),[]);
 f.budget=true;f.searchStatus=429;
 await advancePreviewShares();assert.deepEqual(actions(),[]);
 f.searchStatus=undefined;
 for(const body of [{meta:{result_count:0,next_token:'more'}},{errors:[{}],meta:{result_count:0}},{meta:{result_count:1}}]){
  f.searchResponse=body;
  await advancePreviewShares();assert.deepEqual(actions(),[]);
 }
 f.searchResponse={data:[{id:'101',created_at:f.posted}],meta:{result_count:1}};
 f.lookupStatus=429;
 await advancePreviewShares();assert.deepEqual(actions().map(a=>a.p_kind),['CANDIDATE']);
 assert.ok(f.reads.some(url=>url.pathname==='/2/tweets/101'));
 f.lookupStatus=undefined;
 f.post.entities.urls=[{expanded_url:shareLink(key,'wrong')}];
 f.searchResponse={meta:{result_count:0}};
 await advancePreviewShares();
 assert.equal(actions().at(-1).p_kind,'EMPTY_SEARCH');
 const search=f.reads.find(url=>url.pathname.endsWith('/search/recent'));
 assert.equal(search.searchParams.get('query'),'url:"'+token+'" -is:retweet');
 assert.ok(f.calls.some(([name])=>name==='multilevel_preview_share_searched_v2'));
});

test('paste mode retries a registered address without searching or expiring it',async()=>{
 setup('paste',{closed:true});f.submitted='101';f.savedMode='paste';f.lookupStatus=429;
 await advancePreviewShares();
 assert.deepEqual(actions().map(a=>a.p_kind),['CANDIDATE']);
 assert.ok(!f.reads.some(url=>url.pathname.endsWith('/search/recent')));
});

test('complete search candidates sorted by publication time, and unresolved earlier candidates stop selection',async()=>{
 const time='2026-12-31T00:00:00Z';
 const result=parseTokenSearch({data:[{id:'2',created_at:time},{id:'1',created_at:'2026-12-30T23:00:00Z'}],meta:{result_count:2}});
 assert.deepEqual(result,{status:'READY',ids:['1','2']});
 for(const first of ['INVALID_POST','RETRY']){
  const verified=[];
  const state=await scanConnectionlessOffer('search',token,time,null,null,async()=>result,
    async(_,id)=>{verified.push(id);return id==='1'?first:'HOLDING';},assert.fail,assert.fail);
  assert.deepEqual(verified,first==='RETRY'?['1']:['1','2']);
  assert.equal(state,first==='RETRY'?'RETRY':'HOLDING');
 }
 setup('search');f.budget=false;
 assert.deepEqual(await readOfferTokenSearch(token,f.opened),{status:'RETRY'});
});

test('new copy covers every supported locale, with no English-fill placeholders',async()=>{
 const {CONNECTIONLESS_SHARE_COPY}=await import('../src/lib/i18n/connectionlessShareCopy.ts');
 assert.equal(Object.keys(CONNECTIONLESS_SHARE_COPY).length,29);
 for(const [locale,copy] of Object.entries(CONNECTIONLESS_SHARE_COPY)){
  assert.equal(Object.keys(copy).length,9);
  for(const text of Object.values(copy)) assert.ok(text.trim());
  if(locale!=='en'){
    assert.notEqual(copy.how,CONNECTIONLESS_SHARE_COPY.en.how);
    assert.notEqual(copy.invalid,CONNECTIONLESS_SHARE_COPY.en.invalid);
  }
 }
});

test('definite invalid submission clears the address, permits correction, and never clears on transient failure',async()=>{
 setup('paste');
 f.lookupStatus=429;
 assert.equal(await submit(),'RETRY');
 assert.equal(f.submitted,'101');
 assert.equal(f.rejected,false);
 f.lookupStatus=undefined;
 const urls=f.post.entities;
 f.post.entities=undefined;
 assert.equal(await submit(),'RETRY');
 assert.equal(f.submitted,'101');
 assert.equal(f.rejected,false);
 f.post.entities=urls;
 f.lookupStatus=404;
 assert.equal(await submit(),'INVALID_POST');
 assert.equal(f.submitted,null);
 assert.equal(f.rejected,true);
 assert.equal((await walletRounds('testnet',wallet,true))[0].offers[0].connectionless.rejected,true);
 f.lookupStatus=undefined;
 assert.equal(await observeWalletPost('testnet',wallet,token,'https://x.com/user/status/101'),'HOLDING');
 assert.equal(f.rejected,false);
});

test('expired registered invalid post clears then takes the ordinary paste absence path; no new registration',async()=>{
 setup('paste',{closed:true});
 f.submitted='101'; f.savedMode='paste';
 f.post.entities.urls=[{expanded_url:shareLink(key,'wrong')}];
 await advancePreviewShares();
 assert.equal(f.submitted,null);
 assert.deepEqual(actions().map(a=>a.p_kind),['REJECT','EMPTY_PASTE']);
 const reads=f.reads.length;
 assert.equal(await submit(),'WINDOW_CLOSED');
 assert.equal(f.reads.length,reads);
 assert.equal(f.submitted,null);
});

test('all invalid candidates in a complete token search mark searched and allow one ordinary empty check',async()=>{
 const time='2026-12-29T00:00:00Z';
 for(const outcome of ['INVALID_POST','RETRY']){
  let marked=0,empty=0;
  const ids=[];
  const result=await scanConnectionlessOffer('search',token,time,null,null,
    async()=>({status:'READY',ids:['11','12']}),
    async(_,id)=>{ids.push(id);return id==='11'?'INVALID_POST':outcome;},
    async()=>{empty++;return 'RETRY';},async()=>{marked++;return true;},Date.parse(time)+26*3600000);
  assert.equal(result,'RETRY');assert.deepEqual(ids,['11','12']);
  assert.equal(marked,outcome==='INVALID_POST'?1:0);
  assert.equal(empty,outcome==='INVALID_POST'?1:0);
 }
 setup('search',{closed:true});
 f.searchResponse={data:[{id:'101',created_at:f.posted}],meta:{result_count:1}};
 f.post.entities.urls=[{expanded_url:shareLink(key,'other')}];
 await advancePreviewShares();
 assert.deepEqual(actions().map(a=>a.p_kind),['REJECT','EMPTY_SEARCH']);
 assert.equal(f.calls.filter(([name])=>name==='multilevel_preview_share_searched_v2').length,1);
});

test('connectionless registration is capped at five per wallet per day before registration or paid reads and fails closed',async()=>{
 setup('paste');f.post.entities.urls=[{expanded_url:shareLink(key,'other')}];
 for(let n=0;n<5;n++) assert.equal(await submit(),'INVALID_POST');
 assert.equal(f.limitCalls,5);
 assert.equal(f.reads.length,5);
 assert.equal(await submit(),'RATE_LIMITED');
 assert.equal(f.reads.length,5);
 assert.equal(actions().filter(a=>a.p_kind==='SUBMIT').length,5);
 const calls=f.calls.filter(([name])=>name==='limit');
 assert.deepEqual(calls[0][1],[{scope:'multilevel_connectionless_post_submission',subject:wallet,limit:5,windowSeconds:86400}]);
 assert.ok(f.calls.findIndex(c=>c[0]==='limit')<f.calls.findIndex(c=>c[1]?.p_kind==='SUBMIT'));
 setup('paste');f.limitUnavailable=true;
 assert.equal(await submit(),'RETRY');assert.equal(f.reads.length,0);assert.deepEqual(actions(),[]);
 setup('paste',{author:'42'});
 assert.equal(await submit(),'HOLDING');assert.equal(f.limitCalls,0);
});

test('off continues fixed-author holds without OAuth and with a different later OAuth author',async()=>{
 for(const author of [undefined,'52']){
  setup('paste');assert.equal(await submit(),'HOLDING');
  const binding=actions().at(-1).p_binding;
  process.env.VEINVITE_X_SHARE_WITHOUT_CONNECTION='off';f.author=author;
  f.verdict='VERIFIED';f.offer.checkAt=new Date(Date.now()-1000).toISOString();
  if(!author){
   assert.equal((await walletRounds('testnet',wallet,true))[0].offers[0].link,undefined);
   assert.equal(await submit(),'UNAVAILABLE');
  }
  assert.equal(await advancePreviewShares(),'CHECKED');
  assert.equal(actions().at(-1).p_author,'42');
  assert.equal(actions().at(-1).p_binding,binding);
  assert.equal(actions().at(-1).p_kind,'PUBLIC');
 }
 setup('paste');f.lookupStatus=429;assert.equal(await submit(),'RETRY');
 process.env.VEINVITE_X_SHARE_WITHOUT_CONNECTION='off';f.lookupStatus=undefined;
 assert.equal(await advancePreviewShares(),'CHECKED');
 assert.equal(f.offer.state,'HOLDING');
});
