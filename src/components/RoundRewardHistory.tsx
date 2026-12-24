'use client';

import {useEffect,useRef,useState} from 'react';
import {displayB3tr,labels} from '@/lib/rewards/multilevelSharePolicy';
import type {RoundPayment,RoundPaymentPage} from '@/lib/rewards/roundRewardHistory';
import {getVeChainExplorerTransactionUrl} from '@/lib/vechainExplorer';

const shareState={
  PAID:['X share reward paid','X 공유 보상 지급 완료'],
  RETURNED:['X share reward returned to the pool','X 공유 보상 반환됨'],
  PENDING:['X share reward not paid yet','X 공유 보상 아직 지급 전'],
} as const;

/** Confirmed payments only. `version` changes when the claim cards read a new ledger state. */
export function RoundRewardHistory({wallet,korean,version}:{wallet:string;korean:boolean;version:string}) {
  const [open,setOpen]=useState(false);
  const [rows,setRows]=useState<RoundPayment[]|null>(null);
  const [next,setNext]=useState<number|null>(null);
  const [failed,setFailed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [retry,setRetry]=useState(0);
  const request=useRef<AbortController|null>(null);
  const lang=korean?1:0;

  async function load(before:number|null) {
    request.current?.abort();
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);setFailed(false);
    try {
      const query=new URLSearchParams({wallet,panel:'history'});
      if(before!==null) query.set('before',String(before));
      const response=await fetch('/api/rewards/multilevel/claims?'+query,{cache:'no-store',signal:controller.signal});
      if(!response.ok) throw new Error('HISTORY_UNAVAILABLE');
      const page=await response.json() as RoundPaymentPage;
      if(controller.signal.aborted) return;
      setRows(previous=>before===null?page.rows:[...(previous??[]),...page.rows]);
      setNext(page.next);
    } catch {
      if(!controller.signal.aborted) setFailed(true);
    } finally {
      if(!controller.signal.aborted) setBusy(false);
    }
  }
  useEffect(()=>{
    if(!open) return;
    void load(null);
    return ()=>request.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[open,wallet,version,retry]);

  const time=(value:string)=>new Date(value).toLocaleString(korean?'ko-KR':'en-US',{dateStyle:'medium',timeStyle:'short'});
  const link=(tx:string|null)=>tx&&<a href={getVeChainExplorerTransactionUrl(tx,'testnet')} target="_blank" rel="noopener noreferrer"
    style={{display:'inline-flex',minHeight:44,alignItems:'center',color:'inherit'}}>{korean?'지급 기록 보기':'View payment'}</a>;
  return <details onToggle={event=>setOpen(event.currentTarget.open)} style={{marginBlock:12,overflowWrap:'anywhere'}}>
    <summary style={{minHeight:44,display:'flex',alignItems:'center',fontWeight:700,cursor:'pointer'}}>
      <span aria-hidden="true" style={{marginInlineEnd:8}}>{open?'▾':'▸'}</span>{korean?'보상 받은 내역':'Reward history'}</summary>
    <section aria-label={korean?'보상 받은 내역':'Reward history'} aria-busy={busy}>
      {rows?.map(row=><article key={row.round} style={{borderTop:'1px solid #94a3b855',paddingBlock:12}}>
        <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
          <strong>{korean?row.round+'라운드':'Round '+row.round}</strong>
          <b>{korean?'받은 금액':'Received'} {displayB3tr(row.received)} B3TR</b>
        </div>
        <p style={{marginBlock:4}}>{time(row.paidAt)}</p>
        {row.breakdown.map(part=><div key={part.category} style={{display:'flex',justifyContent:'space-between',gap:8}}>
          <span>{labels[part.category][lang]}</span><span style={{whiteSpace:'nowrap'}}>{displayB3tr(part.baseClaimWei)} B3TR</span></div>)}
        {link(row.tx)}
        {row.shares.map(share=><div key={share.category}>
          <div style={{display:'flex',justifyContent:'space-between',gap:8}}>
            <span>{labels[share.category][lang]} · {shareState[share.state][lang]}</span>
            <span style={{whiteSpace:'nowrap'}}>{displayB3tr(share.amount)} B3TR</span></div>
          {share.paidAt&&<p style={{marginBlock:4}}>{time(share.paidAt)}</p>}
          {link(share.tx)}
        </div>)}
      </article>)}
      {rows?.length===0&&!failed&&<p>{korean?'아직 받은 보상이 없어요.':'No rewards received yet.'}</p>}
      {rows===null&&busy&&<p role="status">{korean?'내역을 불러오고 있어요.':'Loading your history.'}</p>}
      {failed&&<p role="alert">{korean?'내역을 불러오지 못했어요.':'Your history could not be loaded.'}{' '}
        <button type="button" onClick={()=>setRetry(n=>n+1)}>{korean?'다시 확인':'Retry'}</button></p>}
      {next!==null&&!failed&&<button type="button" disabled={busy} style={{minHeight:44}} onClick={()=>void load(next)}>
        {korean?'이전 내역 더 보기':'Show older rewards'}</button>}
    </section>
  </details>;
}
