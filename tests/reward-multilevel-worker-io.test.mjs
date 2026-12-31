// Exercise server modules in a dedicated node:test process with no provider, signer or DB.
import {registerHooks} from 'node:module';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';

const services={
 'server-only':'',
 '@/lib/monitoring/operatorAlert':'export const notifyOperator=async codes=>globalThis.fixture.alerts=codes',
 '@/lib/supabaseServer':'export const supabaseAdmin=globalThis.fixture.db',
 '@/lib/rateLimitServer':'export const enforceRateLimits=async()=>null',
 '@/lib/rewards/rewardXPromotionApiBudget':'export const reserveXApiReadBudget=async()=>true',
 '@/lib/vebetter/network':'export const getVeBetterNetworkConfig=()=>globalThis.fixture.config',
 './onchainPool':'export const VEINVITE_APP_ID="app";export const readVeInviteRewardPoolStatus=async()=>globalThis.fixture.pool',
 './payoutManifest':'export const PAYOUT_MANIFEST_VERSION_V3=3',
 './transactionVerification':`export class RewardTransactionVerificationError extends Error {}
 export async function verifyFinalizedRewardTransactionOnChain(){
   if(globalThis.fixture.wait) await globalThis.fixture.wait;
   if(globalThis.fixture.receipt) return globalThis.fixture.receipt;
   throw Object.assign(new RewardTransactionVerificationError(),{code:globalThis.fixture.failure});
 }
 export async function verifyCanonicalRewardTransactionOnChain(){
   if(!globalThis.fixture.seenBlock) throw Error('No canonical evidence');
   return {blockNumber:globalThis.fixture.seenBlock};
 }`,
 '@vechain/sdk-core':`export const Address={of:v=>v,ofPrivateKey:()=>globalThis.fixture.operator};
 export const Hex={of:v=>({bytes:new Uint8Array(1),toString:()=>'0xab'})};
 export const Transaction={of:()=>({sign:()=>{globalThis.fixture.signs=(globalThis.fixture.signs??0)+1;return globalThis.fixture.tx}}),decode:()=>globalThis.fixture.tx}`,
 '@vechain/sdk-network':`export const ThorClient={at:()=>globalThis.fixture.thor}`,
 './rewardDistributorSecret':'export const prepareRewardDistributorSecret=()=>{globalThis.fixture.prepared=(globalThis.fixture.prepared??0)+1}',
 ethers:`export class Interface{encodeFunctionData(_,args){return JSON.stringify(args)}}`,
};
const hooks=registerHooks({resolve(id,ctx,next){
 if(Object.hasOwn(services,id)) return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(services[id])};
 if(id.startsWith('./')&&!id.endsWith('.ts')&&ctx.parentURL?.includes('/lib/rewards/')) return next(id+'.ts',ctx);
 return next(id,ctx);
}});
const wallet='0x'+'2'.repeat(40),operator='0x'+'3'.repeat(40),pool='0x'+'4'.repeat(40);
const tx={id:'0x'+'1'.repeat(64),encoded:'synthetic'};
const calls=[],sent=[];
let item,due,rows;
globalThis.fixture={operator,tx,config:{network:'testnet',nodeUrl:'https://testnet.vechain.org',x2EarnRewardsPoolAddress:pool},
 pool:{network:'testnet',appId:'app',x2EarnRewardsPoolAddress:pool,appAdmin:wallet,rewardDistributors:[operator],
 effectiveRewardPoolWei:'1000',distributionPaused:false},
 failure:'TX_NOT_FOUND',
 thor:{blocks:{getBestBlockCompressed:async()=>({number:10,gasLimit:10000})},gas:{estimateGas:async()=>({totalGas:100})},
 accounts:{getAccount:async()=>({energy:globalThis.fixture.energy??'1000'})},
 transactions:{buildTransactionBody:async()=>({gas:100,maxFeePerGas:'1'}),sendTransaction:async x=>{sent.push(x);return x}}},
 db:{from(name){calls.push([name]);return {select(){return this},eq(){return this},maybeSingle:async()=>({data:{referral_key:'abcdefghijklmnop',x_author_id:globalThis.fixture.noAuthor?null:'42'}})}},
 async rpc(name,args){
   calls.push([name,args]);
   if(name==='multilevel_preview_take_claim_transfer_v2'){
     if(globalThis.fixture.noTargetRpc) return {error:{code:'PGRST202'}};
     const lane=globalThis.fixture.lanes[args.p_lane];
     const pos=lane.findIndex(x=>x.round===args.p_round&&x.wallet===args.p_wallet&&x.component==='BASE');
     return {data:pos<0?null:{...lane.splice(pos,1)[0],lease:'target-ticket'}};
   }
   if(name==='multilevel_preview_take_transfer_v2'){
     const next=globalThis.fixture.lanes?globalThis.fixture.lanes[args.p_lane].shift():item;
     return {data:next?{...next,lease:'ticket-'+next.key}:null};
   }
   const data={
    multilevel_preview_due_x_v2:due,multilevel_preview_list_wallet_v2:rows,multilevel_preview_share_check_v2:'HOLDING',multilevel_preview_share_searched_v2:1,
    multilevel_preview_next_transfer_v1:item,multilevel_preview_journal_transfer_v1:'JOURNALED',
    multilevel_preview_payment_watch_v2:{raised:[],resolved:[]},
    multilevel_preview_commit_send_v2:globalThis.fixture.commit??'JOURNALED',
    multilevel_preview_release_transfer_v2:true,multilevel_preview_payment_seen_v2:true,
    multilevel_preview_confirm_transfer_v2:'CONFIRMED',
    multilevel_preview_payout_observe_v2:globalThis.fixture.observe??'WAIT',
    multilevel_preview_payout_retry_v2:globalThis.fixture.retry??'JOURNALED',
    multilevel_preview_payout_halt_v2:true
   };
   if(!Object.hasOwn(data,name)) throw Error('Unexpected RPC');
   return {data:data[name]};
 }}};
const original=globalThis.fetch;
globalThis.fetch=async()=>{throw Error('No network')};
const env={VEINVITE_GROUPED_TRANSFER_TARGET:'testnet',VEBETTER_ALLOW_NODE_OVERRIDE:'false',VEBETTER_ALLOW_CONTRACT_OVERRIDE:'false',VERCEL_ENV:'preview',VECHAIN_NETWORK:'testnet',VEINVITE_PREVIEW_WALLET_ROUNDS_V2:'true',
 NEXT_PUBLIC_SUPABASE_URL:'https://bpppslplhmppxzvdkwxs.supabase.co',
 VEINVITE_MULTILEVEL_PREVIEW_SETTLEMENT_REHEARSAL_ENABLED:'true',VEINVITE_TESTNET_GROUPED_TRANSFERS_ENABLED:'true',
 VEINVITE_MULTILEVEL_TESTNET_TRANSFERS_ENABLED:'true',VEINVITE_MULTILEVEL_TESTNET_SIGNER_ADDRESS:operator,
 VEINVITE_MULTILEVEL_TESTNET_SIGNER_KEY:'mock',VEINVITE_PREVIEW_X_WORKER_ENABLED:'true',
 VEINVITE_X_PROMOTION_DISCOVERY_MODE:'live',VEINVITE_X_PROMOTION_DISCOVERY_STRATEGY:'author',
 VEINVITE_X_PROMOTION_DAILY_READ_CALLS:'1',X_API_BEARER_TOKEN:'mock'};
const old={...process.env};
Object.assign(process.env,env);
after(()=>{hooks.deregister();globalThis.fetch=original;delete globalThis.fixture;
 for(const key of Object.keys(env)) if(key in old) process.env[key]=old[key]; else delete process.env[key]});
const {advanceTestnetClaim,advanceTestnetTransfers,sendClaimNow}=await import('../src/lib/rewards/multilevelPreviewTransfer.ts');
const {advancePreviewShares}=await import('../src/lib/rewards/multilevelPreviewWorker.ts');
const {shareCopy}=await import('../src/lib/rewards/multilevelSharePolicy.ts');

test('production and missing grouped approval cannot access the test ledger',async()=>{
 process.env.VERCEL_ENV='production';
 assert.equal(await advanceTestnetClaim(),'DISABLED');
 assert.equal(await advanceTestnetTransfers(),'DISABLED');
 assert.equal(await advancePreviewShares(),'DISABLED');
 process.env.VERCEL_ENV='preview';
 process.env.VEINVITE_TESTNET_GROUPED_TRANSFERS_ENABLED='false';
 assert.equal(await advanceTestnetClaim(),'DISABLED');
 assert.equal(await advanceTestnetTransfers(),'DISABLED');
 assert.equal(calls.length,0);
 Object.assign(process.env,env);
});
test('the live ledger pays only with every live switch on, and only from the live distributor',async()=>{
 const f=globalThis.fixture,config={...f.config},status={...f.pool},startCalls=calls.length,startSent=sent.length;
 const live={VERCEL_ENV:'production',VECHAIN_NETWORK:'mainnet',NEXT_PUBLIC_SUPABASE_URL:'https://upfjvkidaqtnbmmnhupz.supabase.co',
  VEINVITE_FIVE_LEVEL_LIVE_ENABLED:'true',VEINVITE_FIVE_LEVEL_TRANSFERS_ENABLED:'true',VEINVITE_AUTOMATIC_REWARDS_ENABLED:'true',
  VEINVITE_REWARD_DISTRIBUTOR_ADDRESS:operator,VEINVITE_REWARD_DISTRIBUTOR_PRIVATE_KEY:'mock'};
 try{
  Object.assign(process.env,live);
  Object.assign(f.config,{network:'mainnet',nodeUrl:'https://mainnet.vechain.org'});
  f.pool.network='mainnet';
  item={component:'BASE',round:131,wallet,key:'live',created:'2026-12-01T00:00:00Z',amount:'100',outstanding:'120',state:'READY'};
  for(const [key,value] of [['VEINVITE_FIVE_LEVEL_LIVE_ENABLED','false'],['VEINVITE_FIVE_LEVEL_TRANSFERS_ENABLED','false'],
   ['VEINVITE_AUTOMATIC_REWARDS_ENABLED','false'],['VERCEL_ENV','preview'],['NEXT_PUBLIC_SUPABASE_URL',env.NEXT_PUBLIC_SUPABASE_URL],
   ['VEBETTER_ALLOW_NODE_OVERRIDE','true'],['VEBETTER_ALLOW_CONTRACT_OVERRIDE','true']]){
   const saved=process.env[key];process.env[key]=value;
   assert.equal(await advanceTestnetClaim('SEND'),'DISABLED',key);
   process.env[key]=saved;
  }
  f.config.nodeUrl='https://testnet.vechain.org';
  assert.equal(await advanceTestnetClaim('SEND'),'DISABLED');
  f.config.nodeUrl='https://mainnet.vechain.org';
  assert.equal(calls.length,startCalls,'a closed switch must not even read the ledger');
  delete process.env.VEINVITE_REWARD_DISTRIBUTOR_ADDRESS;
  assert.equal(await advanceTestnetClaim('SEND'),'SIGNER_UNAVAILABLE','the test signer is configured but must not be used');
  process.env.VEINVITE_REWARD_DISTRIBUTOR_ADDRESS=operator;
  assert.equal(sent.length,startSent);
  assert.equal(await advanceTestnetClaim('SEND'),'WAITING_FINALITY');
  assert.equal(sent.length,startSent+1);
  assert.ok(f.prepared>0,'the same secret handling as the existing payments');
  assert.ok(calls.slice(startCalls).every(([,args])=>args?.p_network==='mainnet'));
 }finally{
  for(const key of Object.keys(live)) delete process.env[key];
  Object.assign(process.env,env);Object.assign(f.config,config);Object.assign(f.pool,status);
  item=undefined;calls.length=startCalls;sent.length=startSent;
 }
});
test('no transfer ledger access with a substituted node or contract override',async()=>{
 const count=calls.length;
 const {config}=globalThis.fixture;
 const url=config.nodeUrl;
 try {
   config.nodeUrl='https://mainnet.vechain.org';
   assert.equal(await advanceTestnetClaim(),'DISABLED');
   config.nodeUrl=url;
   for(const key of ['VEBETTER_ALLOW_NODE_OVERRIDE','VEBETTER_ALLOW_CONTRACT_OVERRIDE']){
     process.env[key]='true';
     assert.equal(await advanceTestnetClaim(),'DISABLED');
     process.env[key]='false';
   }
   assert.equal(calls.length,count);
   assert.equal(sent.length,0);
 } finally {config.nodeUrl=url; Object.assign(process.env,env)}
});
test('staging requires explicit selection and cannot reuse the other deployment ledger',async()=>{
 const start=calls.length;
 const {config,pool}=globalThis.fixture;
 try {
   process.env.VECHAIN_NETWORK=config.network='testnet-staging';
   delete process.env.VEINVITE_GROUPED_TRANSFER_TARGET;
   assert.equal(await advanceTestnetClaim(),'DISABLED');
   process.env.VEINVITE_GROUPED_TRANSFER_TARGET='testnet';
   assert.equal(await advanceTestnetClaim(),'DISABLED');
   process.env.VEINVITE_GROUPED_TRANSFER_TARGET='testnet-staging';
   config.network='testnet';
   assert.equal(await advanceTestnetClaim(),'DISABLED');
   assert.equal(calls.length,start);
   config.network='testnet-staging';
   item={component:'BASE',round:131,wallet,key:'sandbox',created:'2026-12-01T00:00:00Z',
     amount:'100',outstanding:'120',state:'READY'};
   assert.equal(await advanceTestnetClaim(),'POOL_UNAVAILABLE');
   assert.equal(calls.at(-1)[1].p_network,'testnet-staging');
   pool.network='testnet-staging';
   assert.equal(await advanceTestnetClaim(),'WAITING_FINALITY');
   assert.equal(calls.at(-1)[1].p_network,'testnet-staging');
   assert.deepEqual(sent.splice(0),[tx]);
 } finally {item=null; config.network=pool.network='testnet'; Object.assign(process.env,env)}
});
test('reserve before sending, recover the same mock transfer, check rotation and finality',async()=>{
 item={component:'BASE',round:130,wallet,key:'example',created:'2026-12-01T00:00:00Z',amount:'0',outstanding:'120',state:'READY'};
 await assert.rejects(advanceTestnetClaim(),/Invalid outstanding/);
 item.amount='100';
 assert.equal(await advanceTestnetClaim(),'WAITING_FINALITY');
 const journal=calls.findLast(([name])=>name==='multilevel_preview_commit_send_v2')[1];
 assert.equal(journal.p_lease,'ticket-example');
 assert.deepEqual(sent,[tx]);
 Object.assign(item,{state:'SUBMITTED',raw:journal.p_raw,tx:journal.p_tx,operator,hash:journal.p_hash,checkpoint:10});
 process.env.VEINVITE_MULTILEVEL_TESTNET_SIGNER_ADDRESS=wallet;
 assert.equal(await advanceTestnetClaim('CHECK'),'SIGNER_MISMATCH');
 assert.equal(sent.length,1);
 Object.assign(process.env,env);
 assert.equal(await advanceTestnetClaim('CHECK'),'WAITING_FINALITY');
 assert.deepEqual(sent,[tx,tx]);
 globalThis.fixture.failure='TX_NOT_FINALIZED';
 assert.equal(await advanceTestnetClaim('CHECK'),'WAITING_FINALITY');
 assert.equal(sent.length,2);
 // Unreadable evidence shows nothing. A matching block is shown as provisional and is not a receipt.
 const seen=()=>calls.filter(([name])=>name==='multilevel_preview_payment_seen_v2');
 const before=seen().length;
 assert.equal(seen().at(-1)[1].p_block,null);
 globalThis.fixture.seenBlock=11;
 assert.equal(await advanceTestnetClaim('CHECK'),'WAITING_FINALITY');
 assert.equal(seen().length,before+1);
 assert.deepEqual(seen().at(-1)[1],{p_network:'testnet',p_key:'example',p_lease:'ticket-example',p_tx:tx.id,p_wallet:wallet,p_amount:'100',p_block:11});
 assert.equal(calls.some(([name])=>name==='multilevel_preview_confirm_transfer_v2'),false);
 globalThis.fixture.receipt={txId:tx.id,txOrigin:operator,totalAmountWei:'100',blockNumber:11,finalizedHeadNumber:12,blockTimestamp:1800000000};
 assert.equal(await advanceTestnetClaim('CHECK'),'CONFIRMED');
 assert.equal(calls.findLast(([name])=>name==='multilevel_preview_confirm_transfer_v2')[1].p_wallet,wallet);
 assert.equal(sent.length,2);
});
test('B broadcasts during a stalled check for A, and C losing its lease cannot broadcast',async()=>{
 const f=globalThis.fixture;
 const oldItem=item;
 const ready={component:'BASE',round:130,wallet:'0x'+'5'.repeat(40),key:'B',created:item.created,amount:'90',outstanding:'210',state:'READY'};
 calls.length=sent.length=0;
 const gate=Promise.withResolvers();
 f.wait=gate.promise;
 delete f.receipt;
 f.failure='TX_NOT_FINALIZED';
 f.lanes={SEND:[ready],CHECK:[oldItem]};
 try {
   const pass=advanceTestnetTransfers();
   await new Promise(resolve=>setImmediate(resolve));
   assert.deepEqual(sent,[tx]);
   assert.equal(calls.find(([name])=>name==='multilevel_preview_commit_send_v2')[1].p_key,'B');
   assert.equal(calls.some(([name,args])=>name==='multilevel_preview_release_transfer_v2'&&args.p_key===oldItem.key),false);
   gate.resolve();
   assert.equal(await pass,'WAITING_FINALITY');
   assert.deepEqual(calls.filter(([name])=>name==='multilevel_preview_take_transfer_v2').map(([,args])=>args.p_lane),['SEND','SEND','CHECK','CHECK','CHECK']);
   assert.equal(calls.filter(([name])=>name==='multilevel_preview_release_transfer_v2').length,2);
   f.lanes={SEND:[{...ready,key:'C'}],CHECK:[]};
   f.commit='STALE';
   assert.equal(await advanceTestnetTransfers(),'TRANSFER_REVIEW_REQUIRED');
   assert.equal(sent.length,1);
   delete f.commit;
   f.lanes={SEND:[{...ready,key:'D',outstanding:'1001'}],CHECK:[]};
   assert.equal(await advanceTestnetTransfers(),'POOL_UNAVAILABLE');
   assert.equal(sent.length,1);
   assert.equal(await advanceTestnetTransfers(),'IDLE');
 } finally {gate.resolve();delete f.wait;delete f.lanes;delete f.commit}
});
test('round 132 stays at two payments a pass, later rounds and all checks are not slowed',async()=>{
 const f=globalThis.fixture;
 const pay=(round,n)=>({component:'BASE',round,wallet,key:'r'+round+'-'+n,created:item.created,amount:'100',outstanding:'120',state:'READY'});
 const five=round=>[1,2,3,4,5].map(n=>pay(round,n));
 const committed=()=>calls.filter(([name])=>name==='multilevel_preview_commit_send_v2').map(([,args])=>args.p_key);
 f.failure='TX_NOT_FINALIZED';
 try {
   calls.length=sent.length=0;
   f.lanes={SEND:five(132),CHECK:Array(6).fill(item)};
   assert.equal(await advanceTestnetTransfers(),'WAITING_FINALITY');
   assert.deepEqual(committed(),['r132-1','r132-2']);
   assert.equal(sent.length,2);
   assert.equal(f.lanes.CHECK.length,0);
   calls.length=sent.length=0;
   f.lanes={SEND:five(133),CHECK:[]};
   assert.equal(await advanceTestnetTransfers(),'WAITING_FINALITY');
   assert.deepEqual(committed().sort(),five(133).map(x=>x.key));
   assert.equal(sent.length,5);
   // A problem stops both slots, so the rest is not sent.
   calls.length=sent.length=0;
   f.lanes={SEND:five(133).map(x=>({...x,outstanding:'1001'})),CHECK:[]};
   assert.equal(await advanceTestnetTransfers(),'POOL_UNAVAILABLE');
   assert.equal(f.lanes.SEND.length,3);
   assert.equal(sent.length,0);
 } finally {delete f.lanes}
});
test('an accepted claim is sent at once from round 133, once, and shown one block later',async()=>{
 const f=globalThis.fixture;
 const ready={component:'BASE',round:133,wallet,key:'now',created:item.created,amount:'100',outstanding:'120',state:'READY'};
 let pauses=0;
 const pause=async()=>{pauses++};
 try {
   calls.length=sent.length=0;
   const older={...ready,round:132,key:'older',wallet:operator};
   const other={...item,round:133,key:'other',wallet:operator};
   const ownCheck={...item,round:133,wallet,component:'BASE',key:ready.key};
   f.lanes={SEND:[older,ready],CHECK:[other,ownCheck]};
   await sendClaimNow('testnet',132,wallet,pause);
   assert.equal(calls.length,0);
   await sendClaimNow('testnet',133,wallet,pause);
   assert.equal(pauses,1);
   assert.equal(sent.length,1);
   assert.deepEqual(f.lanes,{SEND:[older],CHECK:[other]});
   assert.deepEqual(calls.filter(([name])=>name==='multilevel_preview_take_claim_transfer_v2').map(([,args])=>args),[
     {p_network:'testnet',p_lane:'SEND',p_round:133,p_wallet:wallet},
     {p_network:'testnet',p_lane:'CHECK',p_round:133,p_wallet:wallet}]);
   assert.equal(calls.some(([name])=>name==='multilevel_preview_take_transfer_v2'),false);
   await sendClaimNow('testnet',133,wallet,pause);
   assert.deepEqual([pauses,sent.length],[1,1]);
   f.noTargetRpc=true;
   f.lanes={SEND:[older,ready],CHECK:[]};
   await sendClaimNow('testnet',133,wallet,pause);
   assert.equal(f.lanes.SEND.length,2);
   assert.equal(sent.length,1);
   delete f.noTargetRpc;
   f.lanes={SEND:[{...ready,outstanding:'invalid'}],CHECK:[]};
   await sendClaimNow('testnet',133,wallet,pause);
   assert.equal(sent.length,1);
 } finally {delete f.lanes;delete f.noTargetRpc}
});
test('lost broadcast response never signs a replacement and failures stay isolated',async()=>{
 const f=globalThis.fixture;
 const transactions=f.thor.transactions;
 const orig=transactions.sendTransaction;
 calls.length=sent.length=0;
 try {
   transactions.sendTransaction=async x=>{sent.push(x);throw Error('provider timeout')};
   const ready={component:'BASE',round:130,wallet,key:'example',created:item.created,amount:'100',outstanding:'120',state:'READY'};
   f.lanes={SEND:[ready],CHECK:[]};
   assert.equal(await advanceTestnetTransfers(),'TRANSFER_REVIEW_REQUIRED');
   assert.equal(calls.at(-1)[0],'multilevel_preview_release_transfer_v2');
   transactions.sendTransaction=orig;
   f.lanes={SEND:[],CHECK:[item]};
   f.failure='TX_RECEIPT_NOT_FOUND';
   assert.equal(await advanceTestnetTransfers(),'WAITING_FINALITY');
   assert.deepEqual(sent,[tx]);
   f.lanes={SEND:[],CHECK:[item]};
   f.failure='TX_NOT_FOUND';
   assert.equal(await advanceTestnetTransfers(),'WAITING_FINALITY');
   assert.deepEqual(sent,[tx,tx]);
   assert.equal(calls.filter(([name])=>name==='multilevel_preview_commit_send_v2').length,1);
   f.lanes={SEND:[{...ready,key:'D'}],CHECK:[{...item,hash:'invalid'}]};
   assert.equal(await advanceTestnetTransfers(),'TRANSFER_REVIEW_REQUIRED');
   assert.equal(sent.length,3);
 } finally {transactions.sendTransaction=orig;delete f.lanes}
});
test('v1 remains a single journal-only pass',async()=>{
 calls.length=sent.length=0;
 process.env.VEINVITE_PREVIEW_WALLET_ROUNDS_V2='false';
 try {
   item={...item,state:'READY'};
   assert.equal(await advanceTestnetTransfers(),'JOURNALED');
   assert.deepEqual(calls.map(([name])=>name),['multilevel_preview_next_transfer_v1','multilevel_preview_journal_transfer_v1']);
   assert.equal(sent.length,0);
 } finally {Object.assign(process.env,env)}
});
test('one share for the round: one identity, wallet, timeline and post read',async()=>{
 calls.length=0;
 const opened='2026-12-01T00:00:00Z';
 const offers=[{category:'round',token:'token0',state:'OFFERED',post:null}];
 due={wallet,opened,offers,scan:'sweep'};
 rows=[{round:130,offers,base:'27000000000000000000',friends:{onboarding:2,direct:2,active:4},
  breakdown:['onboarding','active','leader'].map(category=>({category,baseClaimWei:'9000000000000000000'}))}];
 const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp=token0&card=leader';
 const posts=[{id:'1',edit_history_tweet_ids:['1'],author_id:'42',created_at:opened,entities:{urls:[{expanded_url:link}]},
  text:shareCopy(rows[0],link)}];
 let reads=0;
 globalThis.fetch=async url=>{
  reads++;
  const path=new URL(url).pathname;
  return Response.json({data:path.includes('/users/')?posts:posts.find(p=>path.endsWith('/'+p.id)),
    includes:{users:[{id:'42',protected:false}]}});
 };
 assert.equal(await advancePreviewShares(),'CHECKED');
 assert.equal(reads,2);
 for(const name of ['multilevel_preview_list_wallet_v2','reward_x_promotion_oauth_proofs','referral_links'])
  assert.equal(calls.filter(c=>c[0]===name).length,1);
 const writes=calls.filter(c=>c[0]==='multilevel_preview_share_check_v2').map(c=>c[1]);
 assert.deepEqual(writes.map(w=>w.p_post),['1']);
 assert.ok(writes.every(w=>w.p_kind==='PUBLIC'&&w.p_scan==='sweep'));
 offers.forEach((o,i)=>{o.post=String(i+1);o.state='HOLDING';o.registeredPost=o.post;o.posted=opened;o.checkAt='2000-01-01T00:00:00Z'});
 const {observeWalletPost,walletRounds}=await import('../src/lib/rewards/multilevelWalletApi.ts');
 const [card]=await walletRounds('testnet',wallet);
 assert.equal(Object.hasOwn(card.offers[0],'registeredPost'),false);
 assert.equal(card.offers[0].link,link);
 const verify=(url)=>observeWalletPost('testnet',wallet,'token0',url);
 assert.equal(await verify('https://x.com/sample/status/321'),'INVALID_POST');
 assert.equal(reads,2);
 offers[0].checkAt=new Date(Date.now()+60000).toISOString();
 assert.equal(await verify(),'HOLDING');
 assert.equal(reads,2);
 offers[0].checkAt='2000-01-01T00:00:00Z';
 assert.equal(await verify(),'HOLDING');
 assert.equal(reads,3);
 assert.equal(calls.at(-1)[1].p_post,'1');
 for(const status of [403,404,429,500]){
  calls.length=0;
  globalThis.fetch=async()=>new Response(null,{status});
  assert.equal(await advancePreviewShares(),'PENDING');
  assert.ok(!calls.some(c=>c[0]==='multilevel_preview_share_check_v2'));
 }
});

test('grouped X binding uses one current offer and rejects expired or unrelated references',async()=>{
 const {previewConnectOffer}=await import('../src/lib/rewards/multilevelPreviewX.ts');
 const {walletRounds}=await import('../src/lib/rewards/multilevelWalletApi.ts');
 globalThis.fixture.noAuthor=true;
 const token='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
 const offer={token,state:'OFFERED',deadline:new Date(Date.now()+60000).toISOString()};
 rows=[{round:130,state:'CONFIRMED',base:'1',breakdown:[],offers:[offer,{...offer,token:'other'}]}];
 assert.equal((await walletRounds('testnet',wallet,false))[0].connectUrl,undefined);
 const [batch]=await walletRounds('testnet',wallet,true);
 assert.equal(new URL(batch.connectUrl,'https://example.org').searchParams.get('inviteCode'),'ml:'+token);
 const check=()=>previewConnectOffer(wallet,'ml:'+token);
 assert.equal((await check()).data.recipient_wallet,wallet);
 assert.equal((await previewConnectOffer(wallet,'ml:wrong')).data,null);
 // Sharing and linking open when the coins arrive, not before and not only after finality.
 rows[0].state='RESERVED';
 assert.equal((await check()).data,null);
 assert.equal((await walletRounds('testnet',wallet,true))[0].connectUrl,undefined);
 rows[0].arrived=true;
 assert.equal((await check()).data.recipient_wallet,wallet);
 assert.equal((await walletRounds('testnet',wallet,true))[0].connectUrl,batch.connectUrl);
 delete rows[0].arrived;
 rows[0].state='CONFIRMED';
 offer.state='HOLDING';
 assert.equal((await check()).data,null);
 offer.state='OFFERED';
 offer.deadline='2000-01-01T00:00:00Z';
 assert.equal((await check()).data,null);
 assert.equal(calls.some(([name])=>name==='multilevel_preview_x_connect_v1'),false);
});

test('automatic absence requires a complete window and a readable public account',async()=>{
 globalThis.fixture.noAuthor=false;
 const opened='2026-12-01T00:00:00Z';
 const offers=[{category:'round',token:'leg1',post:null,state:'OFFERED'}];
 due={wallet,opened,scan:'closed-window',offers};
 rows=[{round:130,offers,base:'10',breakdown:[{category:'leader',baseClaimWei:'10'}]}];
 const writes=()=>calls.filter(([name])=>name==='multilevel_preview_share_check_v2').map(([,args])=>args);
 let profile={id:'42',protected:false};
 let page;
 globalThis.fetch=async raw=>{
   const url=new URL(raw);
   if(url.pathname.endsWith('/tweets')){
     assert.equal(url.searchParams.get('end_time'),'2026-12-02T00:00:01.000Z');
     return Response.json(page);
   }
   assert.equal(url.pathname,'/2/users/42');
   return Response.json({data:profile});
 };
 for(page of [{},{meta:{result_count:0,next_token:'more'}},{meta:{result_count:1}},
   {errors:[{}],meta:{result_count:0}},{data:[{author_id:'42',id:'11'}],meta:{result_count:1}}]){
   calls.length=0;
   await advancePreviewShares();
   assert.deepEqual(writes(),[]);
 }
 page={meta:{result_count:0}};
 for(profile of [{id:'42',protected:true},{id:'52',protected:false},{id:'42'}]){
   calls.length=0;await advancePreviewShares();assert.deepEqual(writes(),[]);
 }
 profile={id:'42',protected:false};
 await advancePreviewShares();
 assert.deepEqual(writes().map(a=>[a.p_token,a.p_kind,a.p_scan]),[['leg1','ABSENT','closed-window']]);
 calls.length=0;
 globalThis.fixture.noAuthor=true;
 await advancePreviewShares();
 assert.equal(writes()[0].p_kind,'UNLINKED');
 globalThis.fixture.noAuthor=false;
});

test('in-window account protection is distinct from a 404, a late privacy change or provider errors',async()=>{
 const opened=new Date(Date.now()-30*3600000).toISOString();
 const posted=new Date(Date.now()-13*3600000).toISOString();
 const offers=[{category:'round',token:'sharing',post:'411',registeredPost:'411',posted,
   state:'HOLDING',checkAt:new Date(Date.now()+11*3600000).toISOString()}];
 due={wallet,opened,scan:'during',offers};
 rows=[{round:130,offers,base:'100',breakdown:[{category:'active',baseClaimWei:'100'}]}];
 const kinds=()=>calls.filter(([name])=>name==='multilevel_preview_share_check_v2').map(([,args])=>args.p_kind);
 let protectedUser=false;
 globalThis.fetch=async url=>new URL(url).pathname.includes('/users/')?
   Response.json({data:{id:'42',protected:protectedUser}}):new Response(null,{status:404});
 calls.length=0;await advancePreviewShares();assert.deepEqual(kinds(),[]);
 protectedUser=true;
 calls.length=0;await advancePreviewShares();assert.deepEqual(kinds(),['PRIVATE']);
 offers[0].checkAt='2020-01-01T00:00:00Z';
 calls.length=0;await advancePreviewShares();assert.deepEqual(kinds(),[]);
});

test('revisions are checked against the first publication even if the latest post was restored',async()=>{
 const posted=new Date(Date.now()-13*3600000).toISOString();
 const offers=[{category:'round',token:'edit',post:'501',registeredPost:'501',posted,
   state:'HOLDING',checkAt:new Date(Date.now()+11*3600000).toISOString()}];
 due={wallet,opened:posted,scan:'during',offers};
 rows=[{round:130,offers,base:'100',breakdown:[{category:'leader',baseClaimWei:'100'}]}];
 const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp=edit&card=leader';
 const text=shareCopy(rows[0],link);
 const editions=['501','502','503'];
 let change;
 globalThis.fetch=async raw=>{
   const id=new URL(raw).pathname.split('/').at(-1);
   if(id==='502'&&change===null) return new Response(null,{status:429});
   const created_at=new Date(Date.parse(posted)+1000*editions.indexOf(id)).toISOString();
   return Response.json({data:{id,author_id:'42',created_at,text:id==='502'?change:text,
     edit_history_tweet_ids:editions,entities:{urls:[{expanded_url:link}]}},
     includes:{users:[{id:'42',protected:false}]}});
 };
 for(const [body,expected] of [[null,[]],[text.replace('Round 130','Round 130.5'),['EDITED']],[text+' OK',['PUBLIC']]]){
    change=body;calls.length=0;await advancePreviewShares();
    const writes=calls.filter(([name])=>name==='multilevel_preview_share_check_v2').map(([,args])=>args);
    assert.deepEqual(writes.map(a=>a.p_kind),expected);
    assert.ok(writes.every(a=>a.p_created===posted&&a.p_post==='501'));
 }
});

test('an X API that knows only post names still confirms a share and proves an empty window',async()=>{
 const listed=new Set(['created_at','entities']);
 const opened=new Date(Date.now()-30*3600000).toISOString();
 const offers=[{category:'round',token:'named',post:null,state:'OFFERED'}];
 due={wallet,opened,scan:'names',offers};
 rows=[{round:130,offers,base:'100',breakdown:[{category:'active',baseClaimWei:'100'}]}];
 const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp=named&card=active';
 const post={id:'901',edit_history_post_ids:['901'],author_id:'42',created_at:opened,
   text:shareCopy(rows[0],link),entities:{urls:[{expanded_url:link}]}};
 const other={...post,id:'902',edit_history_post_ids:['902'],text:'Hello',entities:{}};
 let timeline;
 globalThis.fetch=async raw=>{
   const url=new URL(raw),fields=url.searchParams.get('post.fields');
   if(url.searchParams.has('tweet.fields')||fields?.split(',').some(name=>!listed.has(name)))
     return Response.json({errors:[{}]},{status:400});
   const users=[{id:'42',protected:false}];
   if(/^\/2\/users\/\d+$/.test(url.pathname)) return Response.json({data:users[0]});
   return Response.json(url.pathname.endsWith('/tweets')?{data:[timeline],meta:{result_count:1}}:{data:post,includes:{users}});
 };
 for(const [found,expected] of [[post,'PUBLIC'],[other,'ABSENT']]){
   timeline=found;calls.length=0;await advancePreviewShares();
   assert.deepEqual(calls.filter(([name])=>name==='multilevel_preview_share_check_v2').map(([,args])=>args.p_kind),[expected]);
 }
});

test('an unreadable matching candidate is protected before absence can be considered',async()=>{
 const opened='2026-12-01T00:00:00Z';
 const offers=[{category:'round',token:'kept',post:null,state:'OFFERED'}];
 due={wallet,opened,scan:'query',offers};
 rows=[{round:130,offers,base:'100',breakdown:[{category:'active',baseClaimWei:'100'}]}];
 const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp=kept';
 globalThis.fetch=async raw=>new URL(raw).pathname.endsWith('/tweets')?
   Response.json({data:[{author_id:'42',id:'811',edit_history_tweet_ids:['811'],created_at:opened,
    text:link,entities:{urls:[{expanded_url:link}]}}],meta:{result_count:1}}):new Response(null,{status:503});
 calls.length=0;await advancePreviewShares();
 const writes=calls.filter(([name])=>name==='multilevel_preview_share_check_v2');
 assert.deepEqual(writes.map(([,a])=>a.p_kind),['CANDIDATE']);
});

test('only a completed search without a possible post counts, so failures are repeated soon',async()=>{
 const {scanShares}=await import('../src/lib/rewards/multilevelShareScan.ts');
 const run=async(hours,timeline,verdict='HOLDING')=>{
  const done=[],opened=new Date(Date.now()-hours*3600000).toISOString();
  await scanShares({opened,offers:[{token:'one',post:null},{token:'two',post:null}]},'42','key',
   async()=>({status:'READY',truncated:false,posts:[],...timeline}),async()=>verdict,undefined,
   async tokens=>{done.push(...tokens)});
  return done;
 };
 const shared=hours=>({posts:[{id:'7',author_id:'42',created_at:new Date(Date.now()-hours*3600000+60000).toISOString(),
  entities:{urls:[{expanded_url:'https://veinvite.vercel.app/s/key?xp=one'}]}}]});
 assert.deepEqual(await run(2,{}),['one','two']);
 for(const status of ['BUDGET_LIMIT','COOLDOWN','UNAVAILABLE']) assert.deepEqual(await run(2,{status}),[]);
 // A valid or unresolved candidate does not count as missing; a definitively invalid one does.
 assert.deepEqual(await run(2,shared(2)),['two']);
 assert.deepEqual(await run(2,shared(2),'RETRY'),['two']);
 assert.deepEqual(await run(2,shared(2),'INVALID_POST'),['one','two']);
 // A busy account can hide its share behind newer posts until the window closes.
 assert.deepEqual(await run(2,{truncated:true}),[]);
 assert.deepEqual(await run(26,{truncated:true}),['one','two']);
});


test('insufficient VTHO does not sign or journal; after topping up the next pass pays',async()=>{
 const f=globalThis.fixture,oldItem=item;
 item={component:'BASE',round:133,wallet,key:'gas-check',created:'2026-12-01T00:00:00Z',amount:'100',outstanding:'120',state:'READY'};
 Object.assign(process.env,env); calls.length=sent.length=0;
 const before=f.signs??0;
 try {
   f.energy='99';
   assert.equal(await advanceTestnetClaim(),'PAYOUT_GAS_LOW');
   assert.equal(f.signs??0,before);
   assert.equal(calls.some(([name])=>name==='multilevel_preview_commit_send_v2'),false);
   assert.deepEqual(f.alerts,['PAYOUT_GAS_LOW']);
   f.energy='100';
   assert.equal(await advanceTestnetClaim(),'WAITING_FINALITY');
   assert.equal(f.signs,before+1);
   assert.equal(sent.length,1);
 } finally {item=oldItem;delete f.energy;delete f.alerts}
});

test('only the recovery ledger can authorize replacement; a prior successful receipt stops it',async()=>{
 const f=globalThis.fixture,oldItem=item,oldFetch=globalThis.fetch;
 Object.assign(process.env,env); calls.length=sent.length=0;delete f.receipt;
 item={component:'BASE',round:133,wallet,key:'recovery-check',created:'2026-12-01T00:00:00Z',amount:'100',outstanding:'120',state:'READY'};
 const now=Math.floor(Date.now()/1000),id=n=>'0x'+n.toString(16).padStart(8,'0')+'0'.repeat(56);
 let priorSuccess=false;
 try {
  await advanceTestnetClaim();
  const j=calls.find(([name])=>name==='multilevel_preview_commit_send_v2')[1];
  Object.assign(item,{state:'SUBMITTED',raw:j.p_raw,tx:j.p_tx,operator,hash:j.p_hash,checkpoint:j.p_checkpoint,recovery:1,priorAttempts:[]});
  tx.body={blockRef:'0x0000000a00000000',expiration:32};
  f.failure='TX_NOT_FOUND';
  globalThis.fetch=async raw=>{
   const path=new URL(raw).pathname;
   if(path.startsWith('/blocks/')){
    const n=path.endsWith('best')?100:path.endsWith('finalized')?90:Number(path.slice(8));
    return Response.json({id:id(n),number:n,isTrunk:true,timestamp:now});
   }
   if(priorSuccess&&path.endsWith('/receipt'))return Response.json({meta:{txID:tx.id},reverted:false});
   return Response.json(null);
  };
  const before=f.signs;
  f.observe='WAIT';
  assert.equal(await advanceTestnetClaim('CHECK'),'WAITING_FINALITY');
  assert.equal(f.signs,before);
  f.observe='READY';f.retry='STALE';
  await assert.rejects(advanceTestnetClaim('CHECK'),/Transfer lease lost/);
  assert.equal(sent.length,1);
  f.retry='JOURNALED';
  assert.equal(await advanceTestnetClaim('CHECK'),'WAITING_FINALITY');
  assert.equal(sent.length,2);
  f.observe='HALTED';
  assert.equal(await advanceTestnetClaim('CHECK'),'TRANSFER_REVIEW_REQUIRED');
  assert.deepEqual(f.alerts,['PAYOUT_RECOVERY_STOPPED']);
  item.priorAttempts=[{tx:tx.id,raw:j.p_raw,reason:'EXPIRED'}];
  priorSuccess=true;
  const beforeHalt=f.signs;
  assert.equal(await advanceTestnetClaim('CHECK'),'TRANSFER_REVIEW_REQUIRED');
  assert.ok(calls.some(([name])=>name==='multilevel_preview_payout_halt_v2'));
  assert.equal(f.signs,beforeHalt);
  assert.equal(sent.length,2);
 } finally {item=oldItem;globalThis.fetch=oldFetch;delete tx.body;delete f.observe;delete f.retry;delete f.alerts}
});

test('known expired bytes wait without rebroadcast and the CHECK pass continues to other members',async()=>{
 const f=globalThis.fixture,oldItem=item,oldFetch=globalThis.fetch;
 const blocks=f.thor.blocks,oldBest=blocks.getBestBlockCompressed,oldSend=f.thor.transactions.sendTransaction;
 const ready=Array.from({length:3},(_,i)=>({component:'BASE',round:133,wallet:'0x'+String(i+5).repeat(40),
   key:'expired-'+i,created:'2026-12-01T00:00:00Z',amount:'100',outstanding:'300',state:'READY'}));
 const jobs=[];
 try {
  Object.assign(process.env,env);calls.length=sent.length=0;delete f.receipt;
  for(const job of ready){
   item=job;await advanceTestnetClaim();
   const j=calls.filter(([name])=>name==='multilevel_preview_commit_send_v2').at(-1)[1];
   jobs.push({...job,state:'SUBMITTED',tx:j.p_tx,raw:j.p_raw,operator,hash:j.p_hash,checkpoint:j.p_checkpoint,recovery:1,priorAttempts:[]});
  }
  tx.body={blockRef:'0x0000000a00000000',expiration:32};
  globalThis.fetch=async()=>{throw Error('No finalized proof')};
  f.failure='TX_NOT_FOUND';
  blocks.getBestBlockCompressed=async()=>({number:43,timestamp:Math.floor(Date.now()/1000)});
  f.thor.transactions.sendTransaction=async()=>{throw Error('expired transaction rejected')};
  calls.length=sent.length=0;
  f.lanes={SEND:[],CHECK:[...jobs]};
  assert.equal(await advanceTestnetTransfers(),'WAITING_FINALITY');
  assert.deepEqual(calls.filter(([name])=>name==='multilevel_preview_release_transfer_v2').map(([,a])=>a.p_key).sort(),jobs.map(x=>x.key));
  assert.equal(calls.some(([name])=>name==='multilevel_preview_payout_retry_v2'),false);
  assert.equal(sent.length,0);
  delete f.lanes;item=jobs[0];f.thor.transactions.sendTransaction=oldSend;
  // At the exact expiry block, and with an unknown head, retain existing behavior.
  blocks.getBestBlockCompressed=async()=>({number:42,timestamp:Math.floor(Date.now()/1000)});
  assert.equal(await advanceTestnetClaim('CHECK'),'WAITING_FINALITY');
  blocks.getBestBlockCompressed=async()=>{throw Error('Head unavailable')};
  assert.equal(await advanceTestnetClaim('CHECK'),'WAITING_FINALITY');
  assert.equal(sent.length,2);
 } finally {
  item=oldItem;globalThis.fetch=oldFetch;blocks.getBestBlockCompressed=oldBest;f.thor.transactions.sendTransaction=oldSend;
  delete f.lanes;delete tx.body;
 }
});
