import {test} from 'node:test';
import assert from 'node:assert/strict';
import {transactionExpiry,maximumPayoutFee,readPayoutRecoveryEvidence} from '../src/lib/rewards/multilevelPayoutRecovery.ts';

const now=1800000000000, tx='0x'+'a'.repeat(64);
const id=n=>'0x'+n.toString(16).padStart(8,'0')+'0'.repeat(56);
const block=(n,t=now/1000)=>({id:id(n),number:n,timestamp:t,isTrunk:true});
function fake({best=140,final=133,stale=false,reverted=null,presentAtBest=false,failed=false,drift=false}={}) {
  const reads=[];
  const request=async url=>{
    reads.push(url);
    const path=new URL(url).pathname, head=new URL(url).searchParams.get('head');
    if (path==='/blocks/best') return Response.json(block(best,now/1000-(stale?121:0)));
    if (path==='/blocks/finalized') return Response.json(block(final));
    if (path.startsWith('/blocks/')) {
      const n=Number(path.slice(8)); return Response.json({...block(n),isTrunk:!drift});
    }
    if (failed) return new Response('no route',{status:503});
    if (reverted!==null||presentAtBest&&head===id(best)) {
      const meta={txID:tx,blockID:id(130),blockNumber:130};
      return Response.json(path.endsWith('/receipt')?{meta,reverted:reverted??false}:{id:tx,meta});
    }
    return Response.json(null);
  };
  return {reads,request};
}
const proof=(options,expiry=132)=>readPayoutRecoveryEvidence('https://fake.invalid',tx,expiry,fake(options).request,now);
test('expiry is decoded from the block reference; boundary and unfinalized heights do not permit retry',async()=>{
  assert.equal(transactionExpiry({blockRef:'0x00000064abcdef00',expiration:32}),132);
  assert.throws(()=>transactionExpiry({blockRef:'0x12',expiration:32}));
  assert.deepEqual(await proof({best:131,final:120}),{kind:'WAIT'});
  assert.deepEqual(await proof({best:133,final:132}),{kind:'WAIT'});
  assert.deepEqual(await proof({best:140,final:133}),{kind:'EXPIRED',finalized:133,boundary:132});
  const f=fake();
  await readPayoutRecoveryEvidence('https://fake.invalid',tx,132,f.request,now);
  for (const h of [id(133),id(140)]) {
    assert.ok(f.reads.some(s=>s.endsWith('/'+tx+'?head='+h)));
    assert.ok(f.reads.some(s=>s.endsWith('/'+tx+'/receipt?head='+h)));
  }
});
test('interrupted HTTP, lagging node, noncanonical block, or a transaction at best never prove expiry',async()=>{
  for(const options of [{failed:true},{stale:true},{drift:true}]) assert.deepEqual(await proof(options),{kind:'WAIT'});
  assert.deepEqual(await proof({presentAtBest:true}),{kind:'SUCCESS'});
  assert.deepEqual(await readPayoutRecoveryEvidence('https://fake.invalid',tx,132,async()=>{throw Error('timeout')},now),{kind:'WAIT'});
});
test('only a canonical finalized revert proves death; any successful receipt blocks replacement',async()=>{
  assert.deepEqual(await proof({reverted:true,final:129}),{kind:'WAIT'});
  assert.deepEqual(await proof({reverted:true,final:130}),{kind:'REVERTED',finalized:130,boundary:130});
  assert.deepEqual(await proof({reverted:false,final:129}),{kind:'SUCCESS'});
});
test('maximum dynamic transaction fee uses exact integer arithmetic',()=>{
  assert.equal(maximumPayoutFee({gas:100,maxFeePerGas:'0x10000000000000000'}),1844674407370955161600n);
  assert.throws(()=>maximumPayoutFee({gas:100}));
  assert.throws(()=>maximumPayoutFee({gas:100,maxFeePerGas:0}));
});
