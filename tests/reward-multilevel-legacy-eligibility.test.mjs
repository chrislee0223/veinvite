import assert from 'node:assert/strict';
import test from 'node:test';
import {qualifyLegacyActiveMembership} from '../src/lib/rewards/multilevelLegacyEligibility.ts';

const wallet='0x'+'a'.repeat(40);
const code='ABC2345';
const invitation={
  inviteCode:code,network:'mainnet',inviteeWallet:wallet,status:'COMPLETED',
  rewardStatus:'PAID',sybilStatus:'CLEAR',identityLinkStatus:'NO_KNOWN_LINK',
  appsCompleted:3,voteCompleted:true,vot3Converted:true,
  vot3ConversionTxId:'0x'+'b'.repeat(64),
  activationBlock:100,appsCompletedBlock:120,voteCompletedBlock:200,
  voteRoundId:129,
};
const assessment={inviteCode:code,network:'mainnet',state:'CLEAR',revision:4};
const input=(overrides={})=>({
  wallet,network:'mainnet',earningRoundId:130,
  invitation:{...invitation},currentAssessment:{...assessment},
  hasActiveInvalidation:false,hasActiveInviteeWalletRestriction:false,
  ...overrides,
});

test('validated pre-launch completed wallet may be active only in later round',()=>{
  assert.deepEqual(qualifyLegacyActiveMembership(input()),
    {eligible:true,firstOnboardedRoundId:129});
  assert.deepEqual(qualifyLegacyActiveMembership(input({earningRoundId:129})),
    {eligible:false,reason:'ONBOARDING_NOT_OLDER_THAN_ROUND'});
});

test('historically invalidated completed PAID record is never active',()=>{
  assert.deepEqual(qualifyLegacyActiveMembership(input({hasActiveInvalidation:true})),
    {eligible:false,reason:'HISTORICALLY_INVALIDATED'});
  assert.deepEqual(qualifyLegacyActiveMembership(input({
    currentAssessment:{...assessment,state:'RESTRICTED'},
  })),{eligible:false,reason:'CURRENT_SYBIL_NOT_CLEAR'});
  assert.deepEqual(qualifyLegacyActiveMembership(input({
    hasActiveInviteeWalletRestriction:true,
  })),{eligible:false,reason:'CURRENT_WALLET_RESTRICTED'});
});

test('an invitation is not valid from PAID status alone',()=>{
  for(const patch of [
    {sybilStatus:'REVIEW'},{identityLinkStatus:'REVIEW'},
    {voteCompleted:false},{vot3Converted:false},
    {appsCompleted:2},{vot3ConversionTxId:null},
    {voteRoundId:null},{activationBlock:null},
    {appsCompletedBlock:99},{voteCompletedBlock:99},
  ]){
    const x=input({invitation:{...invitation,...patch}});
    const result=qualifyLegacyActiveMembership(x);
    assert.equal(result.eligible,false,JSON.stringify(patch));
  }
});

test('a third dApp after the vote is a finished mission',()=>{
  assert.deepEqual(qualifyLegacyActiveMembership(input({invitation:{...invitation,appsCompletedBlock:250}})),
    {eligible:true,firstOnboardedRoundId:129});
});

test('assessments must be exact, current, and from correct referral and network',()=>{
  for(const patch of [
    {inviteCode:'XYZ2345'},{network:'testnet'},
    {revision:0},{state:'ANALYSIS_PENDING'},
  ]){
    const result=qualifyLegacyActiveMembership(input({
      currentAssessment:{...assessment,...patch},
    }));
    assert.deepEqual(result,{eligible:false,reason:'CURRENT_SYBIL_NOT_CLEAR'});
  }
});

test('unbound, cross-network or wrong-wallet records fail closed',()=>{
  assert.deepEqual(qualifyLegacyActiveMembership(input({invitation:null})),
    {eligible:false,reason:'NO_COMPLETED_ONBOARDING'});
  for(const patch of [
    {status:'ACTIVATING'},{rewardStatus:'PENDING'},
    {inviteeWallet:'0x'+'c'.repeat(40)},{network:'testnet'},
  ]){
    assert.deepEqual(qualifyLegacyActiveMembership(input({
      invitation:{...invitation,...patch},
    })),{eligible:false,reason:'NO_COMPLETED_ONBOARDING'});
  }
});

import {prepareLegacySnapshot} from '../src/lib/rewards/multilevelLegacySnapshot.ts';
const member={...input(),country:null,inviter:null,chosenLanguage:'ko',paidBaseWei:'500',outstandingWei:'9'};
const total={round:130,count:1,network:'mainnet',paidBaseWei:'500',outstandingWei:'9'};
test('legacy snapshot preserves history and debt without creating claims',()=>{
  const x=prepareLegacySnapshot([member],total);
  assert.equal(x.members[0].legacy_base,'500');
  assert.equal(x.debts[0].outstanding,'9');
  assert.equal(x.members[0].first_round,129);
  assert.equal(x.members[0].blocked,false);
  assert.equal(prepareLegacySnapshot([{...member,hasActiveInvalidation:true}],total).members[0].blocked,true);
  assert.deepEqual(Object.keys(x),['members','debts']);
});
test('cutover stops for inconsistent totals, cycles, missing links or unresolved reviews',()=>{
  assert.throws(()=>prepareLegacySnapshot([{...member,inviter:wallet}],total),/CYCLE/);
  assert.throws(()=>prepareLegacySnapshot([{...member,inviter:'0x'+'1'.repeat(40)}],total),/MISSING_PARENT/);
  assert.throws(()=>prepareLegacySnapshot([member],{...total,outstandingWei:'8'}),/TOTAL_MISMATCH/);
  assert.throws(()=>prepareLegacySnapshot([{...member,currentAssessment:null}],total),/SYBIL/);
  assert.throws(()=>prepareLegacySnapshot([member,member],{...total,count:2}),/INVALID_MEMBER/);
});

import {reviewLegacyCutover} from '../src/lib/rewards/multilevelLegacySnapshot.ts';
const parent={network:'mainnet',wallet:'0x'+'1'.repeat(40),verifiedNoParent:true,
 paidBaseWei:'500',outstandingWei:'1234567890123456789012'};
const child={...member,inviter:parent.wallet,paidBaseWei:'0',outstandingWei:'0'};
const totals={...total,rootCount:1,outstandingWei:parent.outstandingWei};
test('preserve top-level debt without inventing an onboarding event',()=>{
 const result=reviewLegacyCutover([child],[parent],totals);
 assert.equal(result.accounts[0].outstanding,parent.outstandingWei);
 assert.equal(result.links.length,1);
 assert.equal(result.links[0].inviter,parent.wallet);
 assert.equal(result.payable,false);
 assert.throws(()=>reviewLegacyCutover([child],[{...parent,verifiedNoParent:false}],totals),/UNVERIFIED_ROOT/);
 assert.throws(()=>reviewLegacyCutover([child],[parent],{...totals,outstandingWei:'0'}),/TOTAL_MISMATCH/);
});
test('active invalidation overrides CLEAR and inconsistent block order remains on hold',()=>{
 const blocked=reviewLegacyCutover([{...child,hasActiveInvalidation:true}],[parent],totals);
 assert.equal(blocked.links[0].restricted,true);
 assert.equal(blocked.links[0].firstRound,null);
 const held=reviewLegacyCutover([{...child,invitation:{...invitation,voteCompletedBlock:99}}],[parent],totals);
 assert.equal(held.holds[0].reason,'INCOMPLETE_LEGACY_PROOF');
 assert.equal(held.links[0].firstRound,null);
 assert.equal(held.accounts[0].outstanding,parent.outstandingWei);
 const pending=reviewLegacyCutover([{...child,invitation:{...invitation,rewardStatus:'ELIGIBLE'}}],[parent],totals);
 assert.equal(pending.holds[0].reason,'RECONCILE_LEGACY_CLAIM');
});
