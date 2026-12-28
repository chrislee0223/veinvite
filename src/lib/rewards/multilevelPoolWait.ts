/** The chain needs one to two hours to make the weekly transfer final. That wait is normal, not a delay. */
const NORMAL_WAIT_MS=150*60_000;
const WEEK_MS=7*24*60*60_000;
/** The transfer is made by hand within the first hours of a round. */
const FIRST_HOURS_MS=6*60*60_000;

/** The ledger calls a pool delayed after five minutes. Visitors see that only when something really stopped. */
export function shownPoolState(state:unknown,closes:unknown,now:number){
  if(state!=='DELAYED') return state;
  const opened=typeof closes==='string'?Date.parse(closes)-WEEK_MS:NaN;
  return now<opened+FIRST_HOURS_MS?'CHECKING':state;
}

/** What to e-mail the operator after one check. Repeats within the same hour stay one e-mail. */
export function poolAlert(notice:string|null|undefined,phase:string,transferredAt:string|undefined,now:number){
  if(phase==='READY') return null;
  if(transferredAt&&now-Date.parse(transferredAt)>=NORMAL_WAIT_MS) return 'POOL_FINALITY_DELAY';
  if(!notice) return null;
  if(notice==='POOL_TRANSFER_REQUIRED') return notice;
  // Later notices only tell the time since the transfer, so a mismatch is read from the phase.
  return phase==='REVIEW'?'POOL_REVIEW':null;
}
