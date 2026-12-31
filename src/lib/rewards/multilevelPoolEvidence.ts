import type {FinalizedRewardTransactionEvidence as Receipt, NormalizedRewardTxEvent as Event} from './transactionVerificationLegacy';

// Pin the same deployments as the voting and rewards contracts in lib/vebetter/network.
// Source: vechain/vebetterdao packages/config/{mainnet,testnet,testnet-staging}.ts
export const allocationPools={
  mainnet:'0x4191776f05f4be4848d3f4d587345078b439c7d3',
  testnet:'0x31884c7c73fa100d4b4d561d10e0fd0079850298',
  'testnet-staging':'0x6f7b4bc19b4dc99005b473b9c45ce2815bbe7533',
} as const;

/** The only node each ledger may be read from or paid through. */
export const LEDGER_NODES={
  mainnet:'https://mainnet.vechain.org',
  testnet:'https://testnet.vechain.org',
  'testnet-staging':'https://testnet.vechain.org',
} as const;

// The operator types the amount with two decimals, so it differs from the allocation by a fraction.
// Seen in the live app: 638.24 moved for an allocation of 638.239...
const ROUNDING=10n**16n;

export type FundingSignal={
  phase:'ALLOCATION_PENDING'|'TRANSFER_REQUIRED'|'CONFIRMING'|'VERIFIED'|'REVIEW'|'READ_FAILED';
  at?:string; reference?:string; amount?:string; balance?:string;
};
type Evidence={receipt:Receipt;index:number;order:number};
type Scope={
  app:string;pool:string;allocation:string;admin:string;round:number;start:number;end:number;
  opens:number;closes:number;balance:string;available:string;enabled:boolean;
  recovery?:boolean;approvedReference?:string;
  signatures:{claim:string;deposit:string;move:string;increase:string};
};
const amountPattern=/^(0|[1-9]\d{0,77})$/;
const bytes32=/^0x[0-9a-f]{64}$/;

function words(e:Event,length:number){
  if(!/^0x[0-9a-f]+$/.test(e.data)||e.data.length!==2+64*length) throw Error('INVALID_EVENT');
  return Array.from({length},(_,i)=>BigInt('0x'+e.data.slice(2+64*i,66+64*i)));
}

function eventsAt({receipt:r,index,order}:Evidence,s:Scope,approved=false) {
  if(!bytes32.test(r.txId)||!bytes32.test(r.blockId)||r.reverted!==false||
     !Number.isSafeInteger(r.blockNumber)||r.blockNumber<s.start||(!approved&&r.blockNumber>s.end)||
     !Number.isSafeInteger(r.finalizedHeadNumber)||!Number.isSafeInteger(r.blockTimestamp)||
     r.blockTimestamp*1000<s.opens||(!approved&&r.blockTimestamp*1000>=s.closes)||
     !Number.isSafeInteger(index)||!Number.isSafeInteger(order)||order<0||
     !r.outputs[index]||!r.clauses[index]||r.clauses.length!==r.outputs.length)
    throw Error('INVALID_POOL_RECEIPT');
  return r.outputs[index].events.filter(e=>e.topics[1]===s.app);
}

function after(a:Evidence,b:Evidence){
  if(a.receipt.blockNumber!==b.receipt.blockNumber) return a.receipt.blockNumber>b.receipt.blockNumber;
  if(a.receipt.blockId!==b.receipt.blockId) return false;
  return a.order===b.order?a.receipt.txId===b.receipt.txId&&a.index>b.index:a.order>b.order;
}

// Use a canonical observation for timing only. Funding requires both finalized
// receipts. A deposit for another voting round or a balance decrease is not fresh money.
export function classifyPool(s:Scope,claims:Evidence[],moves:Evidence[]):FundingSignal {
  const review:FundingSignal={phase:'REVIEW'};
  const sig=s.signatures;
  if(!s.enabled||!Number.isSafeInteger(s.round)||s.round<2||!bytes32.test(s.app)||
    !Number.isFinite(s.opens)||!Number.isFinite(s.closes)||s.closes<=s.opens||
    !amountPattern.test(s.balance)||!amountPattern.test(s.available)) return review;
  const matched=claims.flatMap(item=>{
    const events=eventsAt(item,s);
    const claim=events.filter(e=>e.address===s.allocation&&e.topics[0]===sig.claim);
    if(claim.length!==1||claim[0].topics.length!==3) throw Error('INVALID_ALLOCATION');
    const [round,gross,,,team,net]=words(claim[0],6);
    if(round!==BigInt(s.round-1)) return [];
    const deposit=events.filter(e=>e.address===s.pool&&e.topics[0]===sig.deposit);
    if(deposit.length!==1||deposit[0].topics.length!==3||
      deposit[0].topics[2]!=='0x'+s.allocation.slice(2).padStart(64,'0')||
      words(deposit[0],1)[0]!==net||team!==gross*20n/100n||gross!==team+net)
      throw Error('ALLOCATION_MISMATCH');
    return [{item,net}];
  });
  if(!matched.length) return moves.length||s.recovery?review:{phase:'ALLOCATION_PENDING'};
  if(matched.length!==1||claims.length!==1||moves.length>1) return review;
  const {item:allocation,net}=matched[0];
  const final=(x:Evidence)=>x.receipt.blockNumber<=x.receipt.finalizedHeadNumber;
  const verified=(x:Evidence,amount:bigint):FundingSignal=>{
    const at=new Date(x.receipt.blockTimestamp*1000).toISOString();
    // The amount is only for showing what to expect. The ledger books nothing before finality.
    if(!final(x)||!final(allocation)) return {phase:'CONFIRMING',at,amount:String(amount),balance:s.balance};
    if(BigInt(s.balance)<amount) return {phase:'REVIEW',at};
    return {phase:'VERIFIED',at,reference:x.receipt.txId+':'+x.index,amount:String(amount),balance:s.balance};
  };
  if(net===0n) return moves.length||s.approvedReference?review:verified(allocation,net);
  if(!moves.length){
    if(!final(allocation)) return {phase:'CONFIRMING'};
    return !s.recovery&&BigInt(s.available)>=net?{phase:'TRANSFER_REQUIRED'}:review;
  }
  const move=moves[0];
  const approved=s.recovery&&s.approvedReference===move.receipt.txId+':'+move.index;
  if(s.approvedReference&&!approved) return review;
  const events=eventsAt(move,s,approved).filter(e=>e.address===s.pool&&e.topics[0]===sig.move);
  const clause=move.receipt.clauses[move.index];
  if(events.length!==1||events[0].topics.length!==2||!after(move,allocation)||
    move.receipt.txOrigin!==s.admin||clause.to!==s.pool||clause.value!=='0'||
    !clause.data.startsWith(sig.increase+s.app.slice(2))) return review;
  const [added,,poolAfter]=words(events[0],3);
  const at=new Date(move.receipt.blockTimestamp*1000).toISOString();
  if(added+ROUNDING<=net||added<=0n||poolAfter<added||
    clause.data!==sig.increase+s.app.slice(2)+added.toString(16).padStart(64,'0')) return {phase:'REVIEW',at};
  // Never more than this round's allocation. Money left from earlier rounds is not fresh.
  return verified(move,added<net?added:net);
}
