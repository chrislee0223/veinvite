import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scanShares} from '../src/lib/rewards/multilevelShareScan.ts';
const opened='2026-12-20T12:00:00Z';
const offers=['a','b','c'].map(token=>({token,post:null}));
const post=(id,token,ms=0)=>({id,author_id:'42',created_at:new Date(Date.parse(opened)+ms).toISOString(),
 entities:{urls:[{expanded_url:'https://veinvite.vercel.app/s/key?xp='+token}]}});
test('one author read for three separate rewards, valid even when discovered late',async()=>{
 let calls=0;
 const checked=[];
 const state=await scanShares({opened,offers},'42','key',async()=>{
  calls++;
  return {status:'READY',posts:[post('5','b',86400001),post('6','a',-1),{...post('8','a'),author_id:'9'},
    post('1','a'),post('2','b',86400000),post('3','c',500)]};
 },async(token,id)=>{checked.push([token,id]);return 'HOLDING'});
 assert.equal(calls,1);
 assert.equal(state,'CHECKED');
 assert.deepEqual(checked,[['a','1'],['b','2'],['c','3']]);
});
test('holding posts use exact ID without another timeline read and failures remain pending',async()=>{
 const due={opened,offers:[{token:'a',post:'9'}]};
 assert.equal(await scanShares(due,'42','key',assert.fail,async(t,id)=>{
  assert.equal(id,'9');return 'RETRY';
 }),'PENDING');
 for(const status of ['READY','BUDGET_LIMIT','UNAVAILABLE']){
  assert.equal(await scanShares({opened,offers},'42','key',async()=>({status,posts:[]}),assert.fail),
   status==='READY'?'PENDING':status);
 }
});
test('each reward type has its own link and card, and the search finds a share with or without the card part',async()=>{
 const {shareLink}=await import('../src/lib/rewards/multilevelSharePolicy.ts');
 const {rewardTypeCard}=await import('../src/lib/socialShareCard.ts');
 const {existsSync}=await import('node:fs');
 const types=['onboarding','active','leader'];
 assert.equal(new Set(types.map(t=>rewardTypeCard(t).image)).size,3);
 for(const t of types) assert.ok(existsSync(new URL('../public/'+rewardTypeCard(t).image.split('/').at(-1),import.meta.url)));
 for(const other of [undefined,'toString',['leader'],'x']) assert.equal(rewardTypeCard(other),null);
 for(const url of [shareLink('key','one'),shareLink('key','one','active')]) {
  const opened=new Date(Date.now()-3600000).toISOString();
  const checked=[];
  const state=await scanShares({opened,offers:[{token:'one',post:null}]},'42','key',
   async()=>({status:'READY',posts:[{id:'7',author_id:'42',created_at:new Date().toISOString(),entities:{urls:[{expanded_url:url}]}}]}),
   async(token,id)=>{checked.push([token,id]);return 'HOLDING';});
  assert.deepEqual([state,checked],['CHECKED',[['one','7']]]);
 }
});
