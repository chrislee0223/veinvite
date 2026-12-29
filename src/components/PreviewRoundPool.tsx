'use client';
import {usePreviewPanel,poolMessage,type PoolState} from './usePreviewPanel';
import styles from './RoundPanels.module.css';
import {basePart,categories} from '@/lib/rewards/multilevelSharePolicy';
import type {SupportedLocale} from '@/lib/i18n/locales';
import {firstRoundCopy,wholeB3tr} from '@/lib/i18n/firstRoundCopy';
import {b3trText,fill,roundRewardCopy} from '@/lib/i18n/roundRewardCopy';

type Pool={round:number;state:PoolState;pool:string|null;successes:number;closes:string;
  /** Known from the weekly transfer while the chain still confirms it. */
  expected?:string|null;
  /** The first five-level round: its allocation pays the missions from before the change. */
  sharedBefore?:boolean};
/** Chosen by the owner: what the first five-level pool holds without the allocation still to come. */
const FIRST_POOL_ESTIMATE=3000;

export function PreviewRoundPool({locale,fixture,onTab}:{locale:SupportedLocale;fixture?:Pool;onTab?:(tab:"guide"|"leaderboard")=>void}) {
  const t=roundRewardCopy(locale);
  const response=usePreviewPanel<Pool>('panel=pool',fixture);
  const current=response?.data;
  const expected=current?.state!=='READY'&&/^[1-9]\d{0,77}$/.test(current?.expected??'');
  const amount=current?.state==='READY'?current.pool:expected?current?.expected:null;
  const pool=current&&amount?{...current,pool:amount}:null;
  const state=response?.retry&&current?.state!=='DELAYED'?'RETRY':current?.state;
  const why={onboarding:t.whyOnboarding,active:t.whyActive,leader:t.whyLeader};
  const title=<span className={styles.eyebrow}>{t.pool}{current&&<>{'\u00a0· '}<span className={styles.round}>{fill(t.round,current.round)}</span></>}</span>;
  // This round's own new-reward pool is empty, so nothing waits for its check. Round 132 replaces this by itself.
  if(current?.sharedBefore){
    const [name,leader]=firstRoundCopy(locale);
    return <section aria-label={name} className={styles.pool}>
      <span className={styles.eyebrow}>{name}</span>
      <div role="status" aria-live="polite" className={styles.amount}>
        <span>{wholeB3tr(locale,FIRST_POOL_ESTIMATE,true)}</span><small>{t.expected}</small></div>
      {categories.map((key,i)=>{
        const percent=[60,30,10][i];
        return <details name="reward-category" key={key}>
          <summary>
            <span>{t[key]} <small dir="ltr">{percent}%</small></span>
            <strong>{wholeB3tr(locale,FIRST_POOL_ESTIMATE*percent/100)}</strong>
          </summary>
          <p>{key==='leader'?leader:why[key]}</p>
          {key==='active'&&onTab&&<button type="button" onClick={()=>onTab('guide')}>{t.myNetwork}</button>}
        </details>;
      })}
    </section>;
  }
  return <section aria-label={t.pool} className={styles.pool}>
    {title}
    <div role="status" aria-live="polite" className={pool?styles.amount:`${styles.amount} ${styles.checking}`}>
      {pool?<><span>{b3trText(locale,pool.pool)}</span>{expected&&<small>{t.expected}</small>}</>:poolMessage(state,t)}</div>
    {pool&&response?.retry&&<p>{poolMessage('RETRY',t)}</p>}
    {categories.map((key,i)=>{
      const percent=[60,30,10][i];
      return <details name="reward-category" key={key}>
        <summary>
          <span>{t[key]} <small dir="ltr">{percent}%</small></span>
          <strong>{pool?b3trText(locale,String(BigInt(pool.pool)*BigInt(percent)/100n)):'…'}</strong>
        </summary>
        <p>{why[key]}</p>
        {pool&&i===0&&pool.successes>0&&<div className={styles.estimate}><span>{t.perInvite}</span>
          <b>{b3trText(locale,basePart(BigInt(pool.pool)*60n/100n/BigInt(pool.successes)*70n/100n))}</b></div>}
        {i>0&&onTab&&<button type="button" onClick={()=>onTab(i===1?'guide':'leaderboard')}>{i===1?t.myNetwork:t.roundRanks}</button>}
      </details>;
    })}
  </section>;
}
