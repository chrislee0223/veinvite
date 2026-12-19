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
