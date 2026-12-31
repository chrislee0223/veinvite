import {test} from 'node:test';
import assert from 'node:assert/strict';
import {noticeOpen} from '../src/lib/rewards/roundRewardHistory.ts';

test('server-confirmed open claim can outlive its estimated deadline',()=>{
 const notice={round:132,closes:'2027-01-18T07:30:00Z',base:'1',breakdown:[],seen:false};
 const later=Date.parse('2027-01-18T07:31:00Z');
 assert.equal(noticeOpen(notice,later),false);
 assert.equal(noticeOpen({...notice,awaitingBoundary:true},later),true);
 assert.equal(noticeOpen({...notice,awaitingBoundary:false},later),false);
});
