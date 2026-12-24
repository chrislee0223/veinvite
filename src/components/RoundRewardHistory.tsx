'use client';

import {useEffect,useRef,useState} from 'react';
import styles from './RoundRewards.module.css';
import {displayB3tr,rewardNames} from '@/lib/rewards/multilevelSharePolicy';
import type {RoundPayment,RoundPaymentPage} from '@/lib/rewards/roundRewardHistory';
import {rewardNetwork} from '@/lib/rewards/roundRewardNetwork';
import {getVeChainExplorerTransactionUrl} from '@/lib/vechainExplorer';

const shareState={
  PAID:['Received','받음'],
  RETURNED:['Returned to the pool','보상 풀로 반환'],
  PENDING:['Not paid yet','아직 지급 전'],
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
  const link=(tx:string|null)=>tx&&<a href={getVeChainExplorerTransactionUrl(tx,rewardNetwork)} target="_blank" rel="noopener noreferrer">
    {korean?'지급 기록 보기':'View payment'}<span aria-hidden="true">↗</span></a>;
  return <details className={styles.history} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{korean?'보상 받은 내역':'Reward history'}</summary>
    <section aria-label={korean?'보상 받은 내역':'Reward history'} aria-busy={busy}>
      {rows?.map(row=><article key={row.round}>
        <div className={styles.line}><b>{korean?row.round+'라운드':'Round '+row.round}</b>
          <span className={styles.received}>{korean?'받은 금액':'Received'} {displayB3tr(row.received)} B3TR</span></div>
        <time dateTime={row.paidAt}>{time(row.paidAt)}</time>
        {row.breakdown.map(part=><div key={part.category} className={styles.line}>
          <span>{rewardNames[part.category][lang]}</span><span>{displayB3tr(part.baseClaimWei)} B3TR</span></div>)}
        {link(row.tx)}
        {row.shares.map(share=><div key={share.category} className={styles.shareRow}>
          <div className={styles.line}><span>{korean?'X 공유':'X share'} · {rewardNames[share.category][lang]}</span>
            <span>{displayB3tr(share.amount)} B3TR</span></div>
          <small>{shareState[share.state][lang]}{share.paidAt&&' · '+time(share.paidAt)}</small>
          {link(share.tx)}
        </div>)}
      </article>)}
      {rows?.length===0&&!failed&&<p>{korean?'아직 받은 보상이 없어요.':'No rewards received yet.'}</p>}
      {rows===null&&busy&&<p role="status">{korean?'내역을 불러오고 있어요.':'Loading your history.'}</p>}
      {failed&&<p role="alert">{korean?'내역을 불러오지 못했어요.':'Your history could not be loaded.'}{' '}
        <button type="button" onClick={()=>setRetry(n=>n+1)}>{korean?'다시 확인':'Retry'}</button></p>}
      {next!==null&&!failed&&<button type="button" disabled={busy} onClick={()=>void load(next)}>
        {korean?'이전 내역 더 보기':'Show older rewards'}</button>}
    </section>
  </details>;
}
