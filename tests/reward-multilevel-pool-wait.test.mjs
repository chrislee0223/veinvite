import {test} from 'node:test';
import assert from 'node:assert/strict';
import {poolAlert,shownPoolState} from '../src/lib/rewards/multilevelPoolWait.ts';

const closes='2027-01-04T07:32:36.355+00:00',opened=Date.parse(closes)-7*864e5,hour=36e5;

test('waiting for the chain is shown as checking, a real stop as a delay',()=>{
  assert.equal(shownPoolState('DELAYED',closes,opened+hour),'CHECKING');
  assert.equal(shownPoolState('DELAYED',closes,opened+7*hour),'DELAYED');
  assert.equal(shownPoolState('DELAYED',undefined,opened),'DELAYED');
  for(const state of ['READY','CHECKING','RETRY']) assert.equal(shownPoolState(state,closes,opened),state);
});

test('the operator hears about a transfer to make, a mismatch and a real stop only',()=>{
  const at=new Date(opened).toISOString();
  for(const notice of ['POOL_DELAY_5M','POOL_URGENT_10M','POOL_PROCESSING',null])
    assert.equal(poolAlert(notice,'CONFIRMING',at,opened+hour),null);
  assert.equal(poolAlert('POOL_TRANSFER_REQUIRED','TRANSFER_REQUIRED',undefined,opened),'POOL_TRANSFER_REQUIRED');
  assert.equal(poolAlert('POOL_REVIEW','REVIEW',undefined,opened),'POOL_REVIEW');
  assert.equal(poolAlert('POOL_URGENT_10M','REVIEW',at,opened+hour),'POOL_REVIEW');
  assert.equal(poolAlert(null,'REVIEW',at,opened+hour),null);
  assert.equal(poolAlert(null,'CONFIRMING',at,opened+3*hour),'POOL_FINALITY_DELAY');
  assert.equal(poolAlert('POOL_READY','READY',at,opened+3*hour),null);
});
