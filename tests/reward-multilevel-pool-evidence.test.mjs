import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyPool} from '../src/lib/rewards/multilevelPoolEvidence.ts';
import {watchPool} from '../scripts/preview-round-funding-watch.mjs';

const app='0x'+'a'.repeat(64),pool='0x'+'b'.repeat(40),admin='0x'+'c'.repeat(40),allocation='0x'+'d'.repeat(40);
const signatures={claim:'claim',deposit:'deposit',move:'move',increase:'0x12345678'};
const scope={app,pool,allocation,admin,round:129,start:100,end:119,opens:100000,closes:200000,
  balance:'11000',available:'10000',enabled:true,signatures};
const word=v=>BigInt(v).toString(16).padStart(64,'0');
const data=(...xs)=>'0x'+xs.map(word).join('');
function proof(block,to,input,events){
  return {order:0,index:0,receipt:{txId:data(block+10),blockId:data(block),txOrigin:admin,blockNumber:block,
    finalizedHeadNumber:115,blockTimestamp:block,reverted:false,clauses:[{to,value:'0',data:input}],outputs:[{events}]}};
}
const claim=(round=128,net=10000,gross=12500)=>proof(101,allocation,'0x',[
  {address:pool,topics:['deposit',app,data(allocation)],data:data(net)},
  {address:allocation,topics:['claim',app,data(admin)],data:data(round,gross,1,2,gross-net,net)},
]);
const move=(n=10000,selector=signatures.increase)=>proof(103,pool,selector+app.slice(2)+word(n),
  [{address:pool,topics:['move',app],data:data(n,0,11000)}]);

test('a current finalized net deposit and its matching increase release exactly the fresh amount',()=>{
  assert.deepEqual(classifyPool(scope,[claim()],[move()]),{
    phase:'VERIFIED',amount:'10000',balance:'11000',at:new Date(103000).toISOString(),reference:data(113)+':0'});
  assert.equal(classifyPool(scope,[],[]).phase,'ALLOCATION_PENDING');
  assert.equal(classifyPool(scope,[claim(127)],[]).phase,'ALLOCATION_PENDING');
  assert.equal(classifyPool(scope,[claim()],[]).phase,'TRANSFER_REQUIRED');
  assert.equal(classifyPool({...scope,balance:'0'},[claim(128,0,0)],[]).amount,'0');
  assert.equal(classifyPool({...scope,available:'99'},[claim()],[]).phase,'REVIEW');
});
test('timing begins at inclusion but no balance is released until finality',()=>{
  const pending=move();
  pending.receipt.finalizedHeadNumber=102;
  assert.deepEqual(classifyPool(scope,[claim()],[pending]),{phase:'CONFIRMING',at:new Date(103000).toISOString(),amount:'10000',balance:scope.balance});
  const c=claim();
  c.receipt.finalizedHeadNumber=99;
  assert.deepEqual(classifyPool(scope,[c],[]),{phase:'CONFIRMING'});
  assert.equal(classifyPool(scope,[c],[move()]).phase,'CONFIRMING');
});
test('reject decreases, partial or repeated transfers, bad callers, old rounds, missing funds and wrong event order',()=>{
  const wrong=move();wrong.receipt.txOrigin=pool;
  const early=move();early.receipt.blockNumber=100;
  for(const moves of [[move(10000,'0x88888888')],[move(0)],[move(),move()],[wrong],[early]])
    assert.equal(classifyPool(scope,[claim()],moves).phase,'REVIEW');
  for(const claims of [[],[claim(127)],[claim(),claim()]])
    assert.equal(classifyPool(scope,claims,[move()]).phase,'REVIEW');
  for(const override of [{enabled:false},{balance:'9999'},{balance:'1e4'}])
    assert.equal(classifyPool({...scope,...override},[claim()],[move()]).phase,'REVIEW');
  const m=move(),c=claim();
  m.receipt.blockNumber=c.receipt.blockNumber;m.receipt.blockId=c.receipt.blockId;
  assert.equal(classifyPool(scope,[c],[m]).phase,'REVIEW');
  m.order=1;
  assert.equal(classifyPool(scope,[c],[m]).phase,'VERIFIED');
});
test('a transfer typed with two decimals counts, a missing part does not, and older money is never fresh',()=>{
  const net=531866123456789012345n,gross=net*5n/4n,rich={...scope,balance:String(net*9n),available:String(net*9n)};
  const team=gross*20n/100n,exact=gross-team;
  const c=proof(101,allocation,'0x',[{address:pool,topics:['deposit',app,data(allocation)],data:data(exact)},
    {address:allocation,topics:['claim',app,data(admin)],data:data(128,gross,1,2,team,exact)}]);
  const paid=amount=>{
    const m=proof(103,pool,signatures.increase+app.slice(2)+word(amount),
      [{address:pool,topics:['move',app],data:data(amount,0,net*9n)}]);
    return classifyPool(rich,[c],[m]);
  };
  assert.equal(paid(exact).amount,String(exact));
  assert.equal(paid(531860000000000000000n).amount,'531860000000000000000','rounded down: only what was moved');
  assert.equal(paid(531870000000000000000n).amount,String(exact),'rounded up: only the allocation');
  assert.equal(paid(net*4n).amount,String(exact),'with older money: only the allocation');
  assert.equal(paid(exact-10n**16n).phase,'REVIEW');
  assert.equal(paid(exact/2n).phase,'REVIEW');
});
test('invalid, reverted and out-of-range receipts fail closed',()=>{
  for(const change of [{reverted:true},{blockTimestamp:200},{blockNumber:120},{blockId:'fake'}]){
    const m=move();Object.assign(m.receipt,change);
    assert.throws(()=>classifyPool(scope,[claim()],[m]),/INVALID_POOL_RECEIPT/);
  }
  const c=claim();c.receipt.outputs[0].events[0].topics[1]=data(0);
  assert.throws(()=>classifyPool(scope,[c],[move()]),/MISMATCH/);
  assert.throws(()=>classifyPool(scope,[claim(128,9000)],[move()]),/MISMATCH/);
});
test('one authenticated scan per 30s including processing time, no overlapping retries or redirected secrets',async()=>{
  const env={VERCEL_ENV:'preview',VEINVITE_PREVIEW_POOL_WATCH_ENABLED:'true',VEINVITE_POOL_PREVIEW_URL:'https://veinvite-123456789-veinvite.vercel.app',
    CRON_SECRET:'test',VERCEL_AUTOMATION_BYPASS_SECRET:'fixture'};
  const stop=new AbortController(),delays=[],reports=[],calls=[];
  let time=0;
  const io={signal:stop.signal,now:()=>time,report:(_,phase)=>reports.push(phase),
    request:async(url,opts)=>{
      calls.push([url,opts.redirect,opts.method,opts.headers.authorization]);time+=3000;
      if(calls.length<3)throw Error('redacted');
      return {status:200,json:async()=>({result:{phase:'READY'}})};
    },wait:async ms=>{delays.push(ms);time+=ms;if(delays.length===3)stop.abort()}};
  for(const change of [{VERCEL_ENV:'production'},{VEINVITE_POOL_PREVIEW_URL:'https://veinvite.vercel.app'},
    {CRON_SECRET:''},{VEINVITE_POOL_PREVIEW_URL:env.VEINVITE_POOL_PREVIEW_URL+'.example.org'}])
    await assert.rejects(watchPool({...env,...change},io),/DISABLED/);
  await watchPool(env,io);
  assert.deepEqual(delays,[27000,27000,27000]);
  assert.deepEqual(reports,['UNREACHABLE']);
  assert.deepEqual(calls,Array(3).fill([env.VEINVITE_POOL_PREVIEW_URL+'/api/rewards/multilevel/rehearse-round?task=funding','error','POST','Bearer test']));
});

test('ended funding uses the original allocation, waits for finality and never guesses a transfer',()=>{
  const late={...scope,recovery:true};
  assert.equal(classifyPool(late,[claim()],[move()]).phase,'VERIFIED');
  assert.equal(classifyPool(late,[claim()],[]).phase,'REVIEW');
  assert.equal(classifyPool(late,[claim()],[move(),move()]).phase,'REVIEW');
  assert.equal(classifyPool(late,[],[]).phase,'REVIEW');
  const next=move();
  next.receipt.blockNumber=120;next.receipt.blockTimestamp=201;next.receipt.finalizedHeadNumber=130;
  assert.throws(()=>classifyPool(late,[claim()],[next]),/INVALID_POOL_RECEIPT/);
  const approved={...late,approvedReference:next.receipt.txId+':0'};
  assert.equal(classifyPool(approved,[claim()],[next]).amount,'10000');
  assert.equal(classifyPool(approved,[claim()],[move()]).phase,'VERIFIED','same reference is still verified within the round');
  assert.equal(classifyPool({...approved,approvedReference:data(456)+':0'},[claim()],[next]).phase,'REVIEW');
  next.receipt.finalizedHeadNumber=119;
  assert.equal(classifyPool(approved,[claim()],[next]).phase,'CONFIRMING');
  next.receipt.finalizedHeadNumber=130;next.receipt.txOrigin=pool;
  assert.equal(classifyPool(approved,[claim()],[next]).phase,'REVIEW');
});
