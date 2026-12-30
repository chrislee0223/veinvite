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
    submitted:null,fixed:null,checked:false,verdict:'HOLDING',searchResponse:{meta:{result_count:0}},
    post:{id:'101',author_id:'42',created_at:posted,text:postText,entities:{urls:[{expanded_url:shareLink(key,token)}]},
      edit_history_tweet_ids:['101']},reserve(kind){this.calls.push(['budget',kind]);return this.budget;},
    db:{async rpc(name,args){
      f.calls.push([name,args]);
      if(name==='multilevel_preview_list_wallet_v2') return {data:[f.row]};
      if(name==='multilevel_preview_due_x_v2') return {data:{wallet,opened:f.opened,scan:'fixture-scan',offers:[{token,post:f.offer.registeredPost??null}]}};
      if(name==='multilevel_preview_connectionless_state_v1') return f.missing?{error:{code:'PGRST202'}}:
        {data:{version:1,offers:[{token,author:f.fixed,submitted:f.submitted,checked:f.checked}]}};
      if(name==='multilevel_preview_share_searched_v2') return {data:1};
      if(name==='multilevel_preview_share_check_v2') return {data:f.verdict};
      if(name==='multilevel_preview_connectionless_check_v1'){
        if(args.p_kind==='SUBMIT'){f.submitted=args.p_post;return {data:'REGISTERED'};}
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
  if(!missing)assert.ok(!f.calls.some(([name])=>name==='multilevel_preview_connectionless_state_v1'));
 }
 assert.equal(connectionlessShareMode('PASTE'),'off');
});

test('paste registers before reading a post, rechecks the same offer author even after a different OAuth connection',async()=>{
 setup('paste');
 const [row]=await walletRounds('testnet',wallet,true);
 assert.ok(row.offers[0].link.includes(token));
 assert.deepEqual(row.offers[0].connectionless,{mode:'paste',checked:false,submitted:false});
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
 f.searchResponse={meta:{result_count:0}};
 await advancePreviewShares();
 assert.equal(actions().at(-1).p_kind,'EMPTY_SEARCH');
 const search=f.reads.find(url=>url.pathname.endsWith('/search/recent'));
 assert.equal(search.searchParams.get('query'),'url:"'+token+'" -is:retweet');
 assert.ok(f.calls.some(([name])=>name==='multilevel_preview_share_searched_v2'));
});

test('paste mode retries a registered address without searching or expiring it',async()=>{
 setup('paste',{closed:true});f.submitted='101';f.lookupStatus=429;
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
  assert.equal(Object.keys(copy).length,8);
  for(const text of Object.values(copy)) assert.ok(text.trim());
  if(locale!=='en') assert.notEqual(copy.how,CONNECTIONLESS_SHARE_COPY.en.how);
 }
});
