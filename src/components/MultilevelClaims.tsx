'use client';

import {useEffect, useState} from 'react';

type Claim = {
  key:string; round:number; category:'onboarding'|'active'|'leader'; level:number;
  base:string; x_share:string; state:string|null;
};
const endpoint='/api/rewards/multilevel/claims';

function b3tr(wei:string) {
  const digits=wei.padStart(19,'0');
  const fraction=digits.slice(-18).replace(/0+$/,'');
  return BigInt(digits.slice(0,-18)).toString() + (fraction ? '.'+fraction : '');
}

async function readPage(wallet:string, after:string|null, signal?:AbortSignal) {
  const query=new URLSearchParams({wallet});
  if (after) query.set('after',after);
  const response=await fetch(endpoint+'?'+query,{cache:'no-store',signal});
  if (!response.ok) throw new Error('CLAIM_READ_FAILED');
  return await response.json() as {rows:Claim[];after:string|null};
}

export function MultilevelClaims({wallet,korean}:{wallet:string;korean:boolean}) {
  const [rows,setRows]=useState<Claim[]>([]);
  const [after,setAfter]=useState<string|null>(null);
  const [busy,setBusy]=useState(true);
  const [failed,setFailed]=useState(false);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);
    readPage(wallet,null,controller.signal).then(page=>{
      if (controller.signal.aborted) return;
      setRows(page.rows); setAfter(page.after); setFailed(false);
    }).catch(()=>{if (!controller.signal.aborted) setFailed(true);})
      .finally(()=>{if (!controller.signal.aborted) setBusy(false);});
    return ()=>controller.abort();
  },[wallet,reload]);

  async function more() {
    setBusy(true);
    try {
      const page=await readPage(wallet,after);
      setRows(previous=>[...previous,...page.rows]); setAfter(page.after);
    } catch {setFailed(true);} finally {setBusy(false);}
  }
  async function claim(key:string) {
    setBusy(true);
    try {
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({entitlementKey:key})});
      if (!response.ok) throw new Error('CLAIM_FAILED');
      // Read the ledger again, including when another tab submitted first.
      setReload(previous=>previous+1);
    } catch {setFailed(true); setBusy(false);}
  }
  if (failed) return <p role="status">{korean?'보상 정보를 확인할 수 없습니다.':'Reward details are unavailable.'} <button type="button" disabled={busy} onClick={()=>setReload(x=>x+1)}>{korean?'다시 확인':'Retry'}</button></p>;
  if (!rows.length) return null;
  const labels=korean ? {onboarding:'신규 초대',active:'활동',leader:'리더'} :
    {onboarding:'Onboarding',active:'Activity',leader:'Leader'};
  return <section aria-label={korean?'5단계 보상':'Five-level rewards'}>
    <h2>{korean?'5단계 보상 · 테스트넷':'Five-level rewards · Testnet'}</h2>
    {rows.map(row=><div key={row.key}>
      <strong>{korean?'라운드':'Round'} {row.round} · {labels[row.category]} {row.level>0 && (korean?row.level+'단계':'L'+row.level)}</strong>
      <p>{korean?'기본 보상':'Base reward'} {b3tr(row.base)} B3TR · {korean?'X 공유 몫':'X share'} {b3tr(row.x_share)} B3TR</p>
      {row.state===null ? <button type="button" disabled={busy} onClick={()=>claim(row.key)}>{korean?'기본 보상 수령 신청':'Claim base reward'}</button>
        : <span>{({CONFIRMED:korean?'지급 완료':'Confirmed',EXPIRED:korean?'만료':'Expired',
          HELD_FOR_REVIEW:korean?'검토 중':'Under review',SUBMITTED:korean?'송금 확인 중':'Awaiting confirmation',
          READY:korean?'수령 신청 접수':'Claim requested',RESERVED:korean?'예약됨':'Reserved'} as Record<string,string>)[row.state] ?? (korean?'상태 확인 중':'Checking status')}</span>}
    </div>)}
    {after && <button type="button" disabled={busy} onClick={more}>{korean?'더 보기':'Show more'}</button>}
  </section>;
}
