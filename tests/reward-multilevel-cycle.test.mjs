import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runPreviewCycle} from '../src/lib/rewards/multilevelCycle.ts';
const healthy={funded:true,opened:true,stalePayments:0,staleShares:0,expiredClaims:0};
const work={round:async()=>({state:'OPEN'}),facts:async()=>'CURRENT',shares:async()=>'PENDING',health:async()=>healthy};
test('one combined check with no payment authority and no alarm for a pending post',async()=>{
 assert.deepEqual(await runPreviewCycle(work),{ok:true,alarms:[]});
});
test('provider failure never skips remaining diagnostics or leaks provider messages',async()=>{
 const fail=async()=>{throw Error('private')};
 const r=await runPreviewCycle({round:fail,facts:fail,shares:fail,health:async()=>({...healthy,stalePayments:1,staleShares:2})});
 assert.deepEqual(r,{ok:false,alarms:['ROUND_FAILED','FACTS_DELAY','X_UNAVAILABLE','PAYMENT_DELAY','X_REVIEW']});
});
test('unfunded rounds, blocked reads and failures are visible',async()=>{
 const r=await runPreviewCycle({...work,shares:async()=>'BUDGET_LIMIT',
   health:async()=>({...healthy,funded:false,expiredClaims:1,stalePayments:null})});
 assert.deepEqual(r.alarms,['X_BUDGET_LIMIT','FUNDING_UNVERIFIED','HEALTH_UNAVAILABLE','EXPIRY_DELAY']);
});
test('a projection is refreshed after the round step and its failure is reported separately',async()=>{
 const order=[];
 const step=(name,value)=>async()=>{order.push(name);return value};
 const run=state=>runPreviewCycle({round:step('round',{state:'OPEN'}),facts:step('facts',state),
   shares:step('shares','IDLE'),health:step('health',healthy)});
 for(const state of ['CURRENT','REFRESHED','BUSY','WINDOW_REQUIRED']) assert.deepEqual((await run(state)).alarms,[]);
 assert.deepEqual(order.slice(0,4),['round','facts','shares','health']);
 assert.deepEqual((await run('UNKNOWN')).alarms,['FACTS_DELAY']);
});
