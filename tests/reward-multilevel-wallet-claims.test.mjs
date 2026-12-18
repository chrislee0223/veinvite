import test from 'node:test';
import assert from 'node:assert/strict';
import {previewWalletClaims} from '../src/lib/rewards/multilevelWalletClaimsPreview.ts';
import {calculateMultilevelRound} from '../src/lib/rewards/multilevelRewardPolicy.ts';

const scope = {network:'testnet',roundId:130};
const address = i => '0x'+i.toString(16).padStart(40,'0');
const wallet = address(11);
const debt = n => ({...scope,wallet,outstandingWei:String(n)});
function fixture(values) {
  const total = values.reduce((s,n)=>s+BigInt(n),0n).toString();
  return {roundId:130,reconciled:true,grossEntitlementsWei:total,totalBudgetWei:total,
    generalReturnNextWei:'0',entitlements:values.map((amount,i)=>{
      const category = ['onboarding','active','leader'][i%3];
      return {category,recipientWallet:wallet,eventId:String(i),level:1,grossWei:String(amount),
        entitlementId:['130',category,i,1,wallet].join(':')};
    }).filter(e=>e.grossWei!=='0')};
}

test('one wallet, three categories, one net base claim and three independent X amounts',()=>{
  const [r]=previewWalletClaims(scope,fixture([499,300,200,1]),[debt(100)]);
  assert.deepEqual(r.breakdown.map(x=>x.offsetWei),['50','30','20']);
  assert.deepEqual(r.breakdown.map(x=>x.baseClaimWei),['405','243','162']);
  assert.deepEqual(r.breakdown.map(x=>x.xShareHeldWei),['45','27','18']);
  assert.equal(r.baseClaimWei,'810');
  assert.deepEqual(r.shareCategories,['onboarding','active','leader']);
});

test('full offset never opens a claim or X offer and cannot debit a different wallet',()=>{
  const input=fixture([100,50,0]);
  const [r]=previewWalletClaims(scope,input,[debt(170)]);
  assert.equal(r.remainingDebtWei,'20');
  assert.equal(r.claimable,false);
  assert.deepEqual(r.shareCategories,[]);
  assert.equal(previewWalletClaims(scope,input,[{...debt(170),wallet:address(12)}])[0].baseClaimWei,'135');
  assert.throws(()=>previewWalletClaims(scope,input,[{...debt(1),network:'mainnet'}]),/SCOPE/);
  assert.throws(()=>previewWalletClaims(scope,input,[{...debt(1),roundId:129}]),/SCOPE/);
  assert.throws(()=>previewWalletClaims(scope,input,[debt(1),debt(1)]),/DUPLICATE/);
  input.entitlements.push(input.entitlements[0]);
  assert.throws(()=>previewWalletClaims(scope,input,[]),/DUPLICATE/);
});

test('smallest units, zero categories, proportional rounding and replay conserve value',()=>{
  for(let a=0;a<6;a++) for(let b=0;b<6;b++) for(let c=0;c<6;c++) {
    const total=a+b+c;
    if(!total) continue;
    const input=fixture([a,b,c]);
    for(let d=0;d<=total+1;d++){
      const [r]=previewWalletClaims(scope,input,[debt(d)]);
      assert.equal(Number(r.offsetWei),Math.min(d,total));
      assert.equal(Number(r.remainingDebtWei),Math.max(0,d-total));
      assert.equal(r.breakdown.reduce((s,x)=>s+Number(x.offsetWei),0),Math.min(d,total));
      assert.ok(r.breakdown.every(x=>BigInt(x.offsetWei)<=BigInt(x.grossWei)&&BigInt(x.grossWei)>0n));
      assert.deepEqual(r,previewWalletClaims(scope,input,[debt(d)])[0]);
    }
  }
});

test('round output groups multiple events before applying X rounding',()=>{
  const input=calculateMultilevelRound({roundId:130,participantPoolWei:'34',activeEvents:[],
    onboardingEvents:[1,2].map(i=>({eventId:'e'+i,proofId:'p'+i,actorWallet:address(i),
      uplines:[{wallet,active:true}]}))});
  const [r]=previewWalletClaims(scope,input,[]);
  assert.equal(r.breakdown[0].grossWei,'14');
  assert.equal(r.breakdown[0].xShareHeldWei,'1');
  assert.deepEqual(r.shareCategories,['onboarding']);
});
