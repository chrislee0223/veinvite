import {qualifyLegacyActiveMembership,type LegacyMembershipInput} from './multilevelLegacyEligibility.ts';

type Row=LegacyMembershipInput & {
  inviter:string|null;country:string|null;chosenLanguage:string|null;
  paidBaseWei:string;outstandingWei:string;
};
type Totals={network:Row['network'];round:number;count:number;paidBaseWei:string;outstandingWei:string};
function wei(s:string) {
  if(typeof s!=='string'||!/^(0|[1-9][0-9]{0,77})$/.test(s)) throw Error('INVALID_BALANCE');
  return BigInt(s);
}

// Read-only. Historical base excludes X and is used only in all-time rankings.
// No rows are payable. A blocked ancestor remains in the original graph.
export function prepareLegacySnapshot(rows:Row[],expected:Totals) {
  const seen=new Map<string,string|null>();
  const codes=new Set<string>();
  let paid=0n,debt=0n;
  if(rows.length!==expected.count||!Number.isSafeInteger(expected.round)||expected.round<1)
    throw Error('INCOMPLETE_SNAPSHOT');
  const members=rows.map(row=>{
    const wallet=row.wallet.toLowerCase(),inviter=row.inviter===null?null:row.inviter.toLowerCase();
    if(row.network!==expected.network||row.earningRoundId!==expected.round||seen.has(wallet)||
       (inviter!==null&&!/^0x[0-9a-f]{40}$/.test(inviter))||
       (row.country!==null&&!/^[A-Z]{2}$/.test(row.country))) throw Error('INVALID_MEMBER');
    const proof=qualifyLegacyActiveMembership(row);
    const blocked=!proof.eligible&&['HISTORICALLY_INVALIDATED','CURRENT_WALLET_RESTRICTED'].includes(proof.reason);
    if(!proof.eligible&&!blocked) throw Error(proof.reason);
    const source=row.invitation;
    if(!source||!Number.isSafeInteger(source.voteRoundId)||source.voteRoundId!<1||
       source.voteRoundId!>=expected.round||codes.has(source.inviteCode)) throw Error('INVALID_HISTORY');
    codes.add(source.inviteCode);
    seen.set(wallet,inviter);
    paid+=wei(row.paidBaseWei);
    debt+=wei(row.outstandingWei);
    return {network:row.network,wallet,inviter,blocked,first_round:source.voteRoundId!,
      country:row.country,chosen_language:row.chosenLanguage,legacy_base:row.paidBaseWei};
  });
  const done=new Set<string>();
  for(const wallet of seen.keys()){
    let current:string|null=wallet;
    const path=new Set<string>();
    while(current!==null&&!done.has(current)){
      if(path.has(current)) throw Error('CYCLE');
      path.add(current);
      if(!seen.has(current)) throw Error('MISSING_PARENT');
      current=seen.get(current)!;
    }
    for(const item of path) done.add(item);
  }
  if(paid!==wei(expected.paidBaseWei)||debt!==wei(expected.outstandingWei)) throw Error('TOTAL_MISMATCH');
  return {members,debts:rows.map((r,i)=>({network:r.network,wallet:members[i].wallet,outstanding:r.outstandingWei}))};
}

type RootBalance = Pick<Row,'network'|'wallet'|'paidBaseWei'|'outstandingWei'> & {
  verifiedNoParent:boolean;
};
type ReviewTotals=Totals & {rootCount:number};

// Keep financial accounts distinct from participants. A missing enrollment is never
// proof of activity or a reason to discard a debt. No output here creates a payout.
export function reviewLegacyCutover(rows:Row[],roots:RootBalance[],expected:ReviewTotals) {
  if(roots.length!==expected.rootCount||rows.length!==expected.count||
    !['testnet','testnet-staging','mainnet'].includes(expected.network)||
    !Number.isSafeInteger(expected.round)||expected.round<1) throw Error('INCOMPLETE_SNAPSHOT');
  const parents=new Map<string,string|null>();
  const referred=new Set<string>();
  const codes=new Set<string>();
  const holds:{wallet:string;reason:string}[]=[];
  const accounts:{network:Row['network'];wallet:string;legacy_base:string;outstanding:string}[]=[];
  let paid=0n,debt=0n;
  function add(account:RootBalance|Row,parent:string|null) {
    const wallet=account.wallet.toLowerCase();
    if(account.network!==expected.network||!/^0x[0-9a-f]{40}$/.test(wallet)||parents.has(wallet))
      throw Error('INVALID_ACCOUNT');
    paid+=wei(account.paidBaseWei);
    debt+=wei(account.outstandingWei);
    accounts.push({network:account.network,wallet,legacy_base:account.paidBaseWei,outstanding:account.outstandingWei});
    parents.set(wallet,parent);
    return wallet;
  }
  for(const root of roots){
    if(root.verifiedNoParent!==true) throw Error('UNVERIFIED_ROOT');
    add(root,null);
  }
  const links=rows.map(row=>{
    if(!row.inviter||row.earningRoundId!==expected.round||!row.invitation||
       codes.has(row.invitation.inviteCode)) throw Error('INVALID_HISTORY');
    const inviter=row.inviter.toLowerCase();
    const wallet=add(row,inviter);
    referred.add(inviter);
    codes.add(row.invitation.inviteCode);
    const proof=qualifyLegacyActiveMembership(row);
    const restricted=!proof.eligible&&['HISTORICALLY_INVALIDATED','CURRENT_WALLET_RESTRICTED'].includes(proof.reason);
    if(!proof.eligible&&!restricted) holds.push({wallet,reason:proof.reason});
    if(row.invitation.rewardStatus==='ELIGIBLE') holds.push({wallet,reason:'RECONCILE_LEGACY_CLAIM'});
    return {wallet,inviter,restricted,firstRound:proof.eligible?proof.firstOnboardedRoundId:null};
  });
  for(const root of roots) if(!referred.has(root.wallet.toLowerCase())) throw Error('UNRELATED_ROOT');
  const done=new Set<string>();
  for(const start of parents.keys()){
    const path=new Set<string>();
    let wallet:string|null=start;
    while(wallet!==null&&!done.has(wallet)){
      if(!parents.has(wallet)) throw Error('MISSING_PARENT');
      if(path.has(wallet)) throw Error('CYCLE');
      path.add(wallet);
      wallet=parents.get(wallet)!;
    }
    for(const item of path) done.add(item);
  }
  if(paid!==wei(expected.paidBaseWei)||debt!==wei(expected.outstandingWei)) throw Error('TOTAL_MISMATCH');
  return {accounts,links,holds,payable:false as const};
}
