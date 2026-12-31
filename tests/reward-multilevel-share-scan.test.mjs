import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scanShares} from '../src/lib/rewards/multilevelShareScan.ts';
const opened='2026-12-20T12:00:00Z';
const offers=['a','b','c'].map(token=>({token,post:null}));
const post=(id,token,ms=0)=>({id,author_id:'42',created_at:new Date(Date.parse(opened)+ms).toISOString(),
 entities:{urls:[{expanded_url:'https://veinvite.vercel.app/s/key?xp='+token}]}});
test('one author read for several offers, valid even when discovered late',async()=>{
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
test('a link may carry a reward card, and the search finds a share with or without the card part',async()=>{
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

const token='12345678-1234-4123-8123-123456789012';
const batch={opened,offers:[{token,post:null}]};
const at25h=Date.parse(opened)+25*3600000;
test('definitively invalid candidates count as absence only with the existing window and completeness gates',async(t)=>{
 const posts=[post('11',token,100),post('12',token,200)];
 for(const [now,completeWindow,truncated,allowAbsent,allowSearched] of [
  [at25h-3600001,true,false,false,true],
  [at25h-1,true,false,false,true],
  [at25h,false,false,false,true],
  [at25h,true,true,false,true],
  [at25h-3600000,false,true,false,true],
  [Date.parse(opened)+3600000,false,true,false,false],
  [at25h,true,false,true,true],
 ]){
  t.mock.method(Date,'now',()=>now);
  const checks=[],absences=[],searches=[];
  const result=await scanShares(batch,'42','key',async()=>({status:'READY',completeWindow,truncated,posts}),
   async(_,id)=>{checks.push(id);return 'INVALID_POST'},
   async(value)=>{absences.push(value);return 'PENDING'},
   async(values)=>{searches.push(...values)});
  assert.equal(result,'PENDING');
  assert.deepEqual(checks,['11','12']);
  assert.deepEqual(absences,allowAbsent?[token]:[]);
  assert.deepEqual(searches,allowSearched?[token]:[]);
  t.mock.restoreAll();
 }
});
test('absence still uses the database decision and can finish on a later check',async(t)=>{
 t.mock.method(Date,'now',()=>at25h);
 const results=['PENDING','RETURNED'];
 const absent=[],searched=[];
 const read=async()=>({status:'READY',completeWindow:true,truncated:false,posts:[post('11',token)]});
 for(const expected of ['PENDING','CHECKED']){
  assert.equal(await scanShares(batch,'42','key',read,async()=> 'INVALID_POST',
   async(value)=>{absent.push(value);return results.shift()},
   async(values)=>{searched.push(...values)}),expected);
 }
 assert.deepEqual(absent,[token,token]);
 assert.deepEqual(searched,[token,token]);
});
test('retry or another unverified representation always prevents absence and an empty search record',async(t)=>{
 t.mock.method(Date,'now',()=>at25h);
 const alternative={...post('33',token),entities:{urls:[{expanded_url:'https://example.invalid/?post='+token}]}};
 for(const [posts,expected] of [
  [[post('11',token),post('12',token),post('13',token)],['11','12']],
  [[post('11',token),alternative],['11']],
  [[post('11',token),{...alternative,id:undefined}],['11']],
 ]){
  const checked=[];
  assert.equal(await scanShares(batch,'42','key',async()=>({status:'READY',completeWindow:true,truncated:false,posts}),
   async(_,id)=>{checked.push(id);return id==='12'?'RETRY':'INVALID_POST'},assert.fail,assert.fail),'PENDING');
  assert.deepEqual(checked,expected);
 }
});
test('a representation of the same definitively invalid post is not an unverified candidate',async(t)=>{
 t.mock.method(Date,'now',()=>at25h);
 const original=post('11',token);
 const alternative={...original,entities:{urls:[{expanded_url:'https://example.invalid/?post='+token}]}};
 const searched=[];
 assert.equal(await scanShares(batch,'42','key',async()=>({status:'READY',completeWindow:true,truncated:false,posts:[original,alternative]}),
  async()=> 'INVALID_POST',async()=> 'PENDING',async(values)=>{searched.push(...values)}),'PENDING');
 assert.deepEqual(searched,[token]);
});
test('a later qualifying share made within the deadline is accepted after an invalid earlier post',async(t)=>{
 t.mock.method(Date,'now',()=>at25h);
 const checked=[];
 assert.equal(await scanShares(batch,'42','key',async()=>({status:'READY',completeWindow:true,truncated:false,
   posts:[post('11',token),post('12',token,86400000)]}),
  async(_,id)=>{checked.push(id);return id==='11'?'INVALID_POST':'HOLDING'},assert.fail,assert.fail),'CHECKED');
 assert.deepEqual(checked,['11','12']);
});
test('duplicate observations of a definitively invalid post need only one verification',async(t)=>{
 t.mock.method(Date,'now',()=>at25h);
 const original=post('11',token);
 const checked=[],searched=[];
 assert.equal(await scanShares(batch,'42','key',async()=>({status:'READY',completeWindow:true,truncated:false,posts:[original,original]}),
  async(_,id)=>{checked.push(id);return 'INVALID_POST'},async()=> 'PENDING',async(values)=>{searched.push(...values)}),'PENDING');
 assert.deepEqual(checked,['11']);
 assert.deepEqual(searched,[token]);
});
