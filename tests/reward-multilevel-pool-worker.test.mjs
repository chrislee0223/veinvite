import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const services={
  'server-only':'',
  '@/lib/supabaseServer':'export const supabaseAdmin=globalThis.fixture.db',
  '@/lib/vebetter/network':'export const getVeBetterNetworkConfig=()=>globalThis.fixture.config',
  '@/lib/vebetter/entryEligibility':'export const readVeBetterRoundWindow=async args=>{globalThis.fixture.requestedWindow=args;return globalThis.fixture.window}',
  '@/lib/vebetter/eventOrder':'export const createTransactionIndexResolver=()=>async()=>0',
  './onchainPool':'export const readVeInviteRewardPoolStatus=async()=>globalThis.fixture.status;export const VEINVITE_APP_ID=globalThis.fixture.app',
  './transactionVerificationLegacy':'export const loadCanonicalRewardTransactionEvidence=async tx=>globalThis.fixture.receipts[tx]',
  '@vechain/sdk-network':'export const ThorClient={at:()=>globalThis.fixture.thor}',
  ethers:'export const id=s=>s.split("(")[0].toLowerCase()',
};
const hooks=registerHooks({resolve(id,ctx,next){
  if(Object.hasOwn(services,id))return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(services[id])};
  if(id.startsWith('./')&&!id.endsWith('.ts')&&ctx.parentURL?.includes('/lib/rewards/'))return next(id+'.ts',ctx);
  return next(id,ctx);
}});
after(()=>{hooks.deregister();delete globalThis.fixture});
const app='0x'+'a'.repeat(64),pool='0x'+'b'.repeat(40),admin='0x'+'c'.repeat(40);
const network='testnet',opens=new Date(100000).toISOString();
const {allocationPools}=await import('../src/lib/rewards/multilevelPoolEvidence.ts');
const allocation=allocationPools.testnet;
const calls=[],scans=[];
const data=(...xs)=>'0x'+xs.map(x=>BigInt(x).toString(16).padStart(64,'0')).join('');
const job={phase:'SCAN',round:129,lease:'test-only',opens,closes:new Date(200000).toISOString()};
const claim='allocationrewardsclaimed',move='rewardspoolbalanceupdated';
const receipt=(b,to,input,events)=>({txId:data(b),blockId:data(b+1),blockNumber:b,blockTimestamp:b,txOrigin:admin,
  reverted:false,finalizedHeadNumber:109,clauses:[{to,value:'0',data:input}],outputs:[{events}]});
const fixture=globalThis.fixture={
  app,config:{network,nodeUrl:'https://testnet.vechain.org',x2EarnRewardsPoolAddress:pool},
  window:{network,roundId:129,currentRoundId:129,status:'ACTIVE',roundStartAt:opens,bestBlock:110,voteStartBlock:100},
  status:{network,x2EarnRewardsPoolAddress:pool,appId:app,teamAllocationPercentage:'20',distributionPaused:false,
    appAdmin:admin,effectiveRewardPoolWei:'90',availableFundsWei:'0',rewardsPoolEnabled:true},
  receipts:{
    [data(101)]:receipt(101,allocation,'0x',[
      {address:allocation,topics:[claim,app,data(admin)],data:data(128,100,1,2,20,80)},
      {address:pool,topics:['newdeposit',app,data(allocation)],data:data(80)}]),
    [data(103)]:receipt(103,pool,'increasere'+app.slice(2)+data(80).slice(2),[
      {address:pool,topics:[move,app],data:data(80,0,90)}])
  },
  thor:{logs:{filterRawEventLogs:async query=>{
    scans.push(query);
    if(fixture.fail) throw Error('private provider details');
    const {address,topic0,topic1}=query.criteriaSet[0];
    const blockNumber=topic0===claim?101:103;
    return [{address,topics:[topic0,topic1],meta:{txID:data(blockNumber),blockNumber,clauseIndex:0}}];
  }}},
  db:{rpc:async (name,args)=>{
    calls.push({name,args});
    return {data:name==='multilevel_preview_take_pool_v2'?job:{phase:args.p_phase==='VERIFIED'?'READY':args.p_phase}};
  }},
};
const {advancePreviewFunding:advance}=await import('../src/lib/rewards/multilevelPreviewFunding.ts');

test('preview only, no request-controlled amount, logs bounded to the exact app and round, failures are retryable',async()=>{
  Object.assign(process.env,{VERCEL_ENV:'production',VECHAIN_NETWORK:network,
    NEXT_PUBLIC_SUPABASE_URL:'https://bpppslplhmppxzvdkwxs.supabase.co',
    VEINVITE_PREVIEW_WALLET_ROUNDS_V2:'true',VEINVITE_MULTILEVEL_PREVIEW_SETTLEMENT_REHEARSAL_ENABLED:'true',
    VEINVITE_PREVIEW_POOL_WATCH_ENABLED:'true',VEBETTER_ALLOW_CONTRACT_OVERRIDE:'false',VEBETTER_ALLOW_NODE_OVERRIDE:'false'});
  assert.equal((await advance()).phase,'DISABLED');
  process.env.VERCEL_ENV='preview';process.env.VEINVITE_PREVIEW_POOL_WATCH_ENABLED='false';
  assert.equal((await advance()).phase,'DISABLED');
  assert.equal(calls.length,0);
  process.env.VEINVITE_PREVIEW_POOL_WATCH_ENABLED='true';
  fixture.window.currentRoundId=130;
  assert.equal((await advance()).phase,'REVIEW');
  fixture.window.currentRoundId=129;
  process.env.VEBETTER_ALLOW_NODE_OVERRIDE='true';
  assert.equal((await advance()).phase,'REVIEW');
  assert.equal(scans.length,0);
  process.env.VEBETTER_ALLOW_NODE_OVERRIDE='false';
  assert.equal((await advance()).phase,'READY');
  assert.deepEqual(calls.at(-1),{name:'multilevel_preview_finish_pool_v2',args:{
    p_network:network,p_round:129,p_lease:job.lease,p_phase:'VERIFIED',p_at:new Date(103000).toISOString(),
    p_reference:data(103)+':0',p_amount:'80',p_balance:'90'}});
  assert.equal(scans.length,2);
  for(const q of scans){
    assert.deepEqual(q.range,{unit:'block',from:100,to:110});
    assert.equal(q.criteriaSet[0].topic1,app);
    assert.equal(q.options.limit,3);
  }
  fixture.fail=true;
  assert.equal((await advance()).phase,'READ_FAILED');
  assert.equal(calls.at(-1).args.p_amount,null);
  job.phase='READY';
  const count=calls.length;
  assert.equal((await advance()).phase,'READY');
  assert.equal(calls.length,count+1);
});

test('recovery scans the missing round only after its entire chain range is finalized',async()=>{
  job.phase='SCAN';job.recovery=true;fixture.fail=false;
  Object.assign(fixture.window,{currentRoundId:131,status:'COMPLETED',voteEndBlock:119,roundEndAtEstimated:false,bestBlock:500});
  let finalized=118;
  fixture.thor.blocks={getFinalBlockCompressed:async()=>({number:finalized})};
  const count=scans.length;
  assert.equal((await advance()).phase,'READ_FAILED');
  assert.equal(scans.length,count);
  finalized=119;
  assert.equal((await advance()).phase,'READY');
  assert.deepEqual(fixture.requestedWindow,{roundId:129});
  assert.equal(scans.length,count+2);
  for(const q of scans.slice(count))assert.deepEqual(q.range,{unit:'block',from:100,to:119});
  assert.equal(calls.at(-1).args.p_round,129);
});
