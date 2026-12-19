// Private dry-run. Read the projection via stdin, emit only aggregate counts.
// Synthetic codes, addresses and block markers stand in for prechecked source predicates.
// This is not an import, an independent chain verification or a payout approval.
import {readFileSync} from 'node:fs';
import {reviewLegacyCutover} from '../src/lib/rewards/multilevelLegacySnapshot.ts';
const [source]=JSON.parse(readFileSync(0,'utf8'));
const round=Number(process.argv[2]);
if(!Number.isSafeInteger(round)||round<2) throw Error('EXPECTED_CUTOVER_ROUND');
const wallet=n=>{
 if(!Number.isSafeInteger(n)||n<1) throw Error('INVALID_ALIAS');
 return '0x'+n.toString(16).padStart(40,'0');
};
const rows=[],roots=[];
for(const [id,parent,voteRoundId,pending,invalidated,restricted,clear,proof,paidBaseWei,outstandingWei,noParent] of source.records){
 const base={wallet:wallet(id),network:'mainnet',paidBaseWei,outstandingWei};
 if(parent===null){
   if(voteRoundId!==null) throw Error('MISSING_LINK');
   roots.push({...base,verifiedNoParent:noParent});
   continue;
 }
 if(typeof pending!=='boolean') throw Error('MISSING_STATUS');
 const inviteCode=id.toString(8).replace(/[0-7]/g,x=>'ABCDEFGH'[Number(x)]).padStart(7,'A');
 rows.push({...base,inviter:wallet(parent),earningRoundId:round,hasActiveInvalidation:invalidated,
  hasActiveInviteeWalletRestriction:restricted,currentAssessment:{network:base.network,inviteCode,
   revision:1,state:clear?'CLEAR':'REVIEW'},invitation:{network:base.network,inviteCode,inviteeWallet:base.wallet,
   status:'COMPLETED',rewardStatus:pending?'ELIGIBLE':'PAID',voteRoundId,sybilStatus:clear?'CLEAR':'REVIEW',
   identityLinkStatus:'NO_KNOWN_LINK',appsCompleted:3,voteCompleted:true,vot3Converted:true,
   vot3ConversionTxId:'0x'+'a'.repeat(64),activationBlock:1,appsCompletedBlock:proof?2:4,voteCompletedBlock:3}});
}
const review=reviewLegacyCutover(rows,roots,{network:'mainnet',count:source.completed_count,round,
 rootCount:source.node_count-source.completed_count,paidBaseWei:source.paid,outstandingWei:source.due});
console.log(JSON.stringify({nodes:review.accounts.length,roots:roots.length,
 restricted:review.links.filter(l=>l.restricted).length,
 debts:review.accounts.filter(a=>a.outstanding!=='0').length,
 holds:review.holds.map(h=>h.reason),payable:review.payable}));
