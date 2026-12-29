'use client';

import {useEffect,useRef,useState} from 'react';
import styles from './RoundRewards.module.css';
import type {SupportedLocale} from '@/lib/i18n/locales';
import {b3trText,fill,roundRewardCopy,roundRewardTime} from '@/lib/i18n/roundRewardCopy';
import {LEADERBOARD_COPY} from '@/lib/i18n/leaderboardCopy';
import {fetchWithin} from '@/lib/fetchWithin';
import {peekOwnPanel,takeOwnPanel} from '@/lib/homeOwnPanels';
import type {RoundPayment,RoundPaymentPage} from '@/lib/rewards/roundRewardHistory';
import {rewardNetwork} from '@/lib/rewards/roundRewardNetwork';
import {getVeChainExplorerTransactionUrl} from '@/lib/vechainExplorer';

const shareState={PAID:'sharePaid',RETURNED:'shareReturned',PENDING:'notPaid'} as const;

/**
 * Confirmed payments only. Someone without one sees nothing here, not an empty list: the list knows only the
 * five-level rewards, and "none yet" would be wrong for anyone paid before them. `version` changes when the claim cards
 * read a new ledger state.
 */
// Kept while the app is open, so that the line does not vanish and come back with each visit to the home tab.
let kept:{wallet:string;rows:RoundPayment[];next:number|null}|null=null;

export function RoundRewardHistory({wallet,locale,version}:{wallet:string;locale:SupportedLocale;version:string}) {
  const [first]=useState(()=>peekOwnPanel<RoundPaymentPage>('history',wallet)??(kept?.wallet===wallet?kept:null));
  const [rows,setRows]=useState<RoundPayment[]|null>(first?.rows??null);
  const [next,setNext]=useState<number|null>(first?.next??null);
  const [failed,setFailed]=useState(false);
  // A first read that failed proves nothing, so the list stays reachable until an answer says it is empty.
  const [unsure,setUnsure]=useState(false);
  const [busy,setBusy]=useState(false);
  const [retry,setRetry]=useState(0);
  const request=useRef<AbortController|null>(null);
  const t=roundRewardCopy(locale);

  async function load(before:number|null) {
    request.current?.abort();
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);setFailed(false);
    try {
      let page=before===null?await takeOwnPanel<RoundPaymentPage>('history',wallet):null;
      if(!page) {
        const query=new URLSearchParams({wallet,panel:'history'});
        if(before!==null) query.set('before',String(before));
        const response=await fetchWithin(20000,'/api/rewards/multilevel/claims?'+query,{cache:'no-store',signal:controller.signal});
        if(!response.ok) throw new Error('HISTORY_UNAVAILABLE');
        page=await response.json() as RoundPaymentPage;
      }
      if(controller.signal.aborted) return;
      setRows(previous=>before===null?page.rows:[...(previous??[]),...page.rows]);
      setNext(page.next);
      if(before===null) kept={wallet,rows:page.rows,next:page.next};
    } catch {
      if(!controller.signal.aborted) {setFailed(true);setUnsure(true);}
    } finally {
      if(!controller.signal.aborted) setBusy(false);
    }
  }
  useEffect(()=>{
    void load(null);
    return ()=>request.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[wallet,version,retry]);

  if(rows?!rows.length:!unsure) return null;
  const time=(value:string)=>roundRewardTime(locale,value);
  const link=(tx:string|null)=>tx&&<a href={getVeChainExplorerTransactionUrl(tx,rewardNetwork)} target="_blank" rel="noopener noreferrer">
    {t.viewPayment}<span aria-hidden="true">↗</span></a>;
  return <details className={styles.history} onToggle={event=>{if(event.currentTarget.open&&!failed) void load(null);}}>
    <summary>{t.history}</summary>
    <section aria-label={t.history} aria-busy={busy}>
      {rows?.map(row=><article key={row.round}>
        <div className={styles.line}><b>{fill(t.round,row.round)}</b>
          <span className={styles.received}>{t.received} {b3trText(locale,row.received)}</span></div>
        <time dateTime={row.paidAt}>{time(row.paidAt)}</time>
        {row.breakdown.map(part=><div key={part.category} className={styles.line}>
          <span>{t[part.category]}</span><span>{b3trText(locale,part.baseClaimWei)}</span></div>)}
        {link(row.tx)}
        {row.shares.map(share=><div key={share.category} className={styles.shareRow}>
          <div className={styles.line}><span>{t.xShare} · {t[share.category]}</span>
            <span>{b3trText(locale,share.amount)}</span></div>
          <small>{t[shareState[share.state]]}{share.paidAt&&' · '+time(share.paidAt)}</small>
          {link(share.tx)}
        </div>)}
      </article>)}
      {rows===null&&busy&&<p role="status">{t.historyLoading}</p>}
      {failed&&<p role="alert">{t.historyFailed}{' '}
        <button type="button" onClick={()=>setRetry(n=>n+1)}>{LEADERBOARD_COPY[locale].retry}</button></p>}
      {next!==null&&!failed&&<button type="button" disabled={busy} onClick={()=>void load(next)}>
        {t.older}</button>}
    </section>
  </details>;
}
