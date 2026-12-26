import test from 'node:test';
import assert from 'node:assert/strict';
import {historyCursor,noticeOpen} from '../src/lib/rewards/roundRewardHistory.ts';

test('a damaged history cursor is refused instead of showing the first page again',()=>{
  assert.equal(historyCursor(null),null);
  assert.equal(historyCursor('128'),128);
  for(const value of ['','0','-1','1.5','1e3',' 12','12abc','9999999999999999999']) assert.equal(historyCursor(value),undefined);
});

test('a notice is offered only before its deadline',()=>{
  const notice={round:1,closes:'2030-01-01T00:00:00Z',base:'1',breakdown:[],seen:false};
  const end=Date.parse(notice.closes);
  assert.equal(noticeOpen(notice,end-1),true);
  assert.equal(noticeOpen(notice,end),false);
  assert.equal(noticeOpen({...notice,closes:'broken'},0),false);
  assert.equal(noticeOpen(null,0),false);
});
