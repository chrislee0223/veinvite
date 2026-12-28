'use client';
import {usePreviewPanel,poolMessage,type PoolState} from './usePreviewPanel';
import styles from './RoundPanels.module.css';
import {basePart,categories} from '@/lib/rewards/multilevelSharePolicy';
import type {SupportedLocale} from '@/lib/i18n/locales';
import {firstRoundCopy} from '@/lib/i18n/firstRoundCopy';
import {b3trText,fill,roundRewardCopy} from '@/lib/i18n/roundRewardCopy';

type Pool={round:number;state:PoolState;pool:string|null;successes:number;closes:string;
  /** Known from the weekly transfer while the chain still confirms it. */
  expected?:string|null;
  /** The first five-level round: its allocation pays the missions from before the change. */
  sharedBefore?:boolean};
export function PreviewRoundPool({locale,fixture,onTab}:{locale:SupportedLocale;fixture?:Pool;onTab?:(tab:"guide"|"leaderboard")=>void}) {
  const t=roundRewardCopy(locale);
  const response=usePreviewPanel<Pool>('panel=pool',fixture);
  const current=response?.data;
  const expected=current?.state!=='READY'&&/^[1-9]\d{0,77}$/.test(current?.expected??'');
  const amount=current?.state==='READY'?current.pool:expected?current?.expected:null;
  const pool=current&&amount?{...current,pool:amount}:null;
  const state=response?.retry&&current?.state!=='DELAYED'?'RETRY':current?.state;
  const why={onboarding:t.whyOnboarding,active:t.whyActive,leader:t.whyLeader};
  const title=<span className={styles.eyebrow}>{t.pool}{current?' · '+fill(t.round,current.round):''}</span>;
  // Its new-reward pool is never shown, so nobody has to wait for the check either.
  if(current?.sharedBefore) return <section aria-label={t.pool} className={styles.pool}>
    {title}<p role="status" aria-live="polite">{firstRoundCopy(locale)}</p>
  </section>;
  return <section aria-label={t.pool} className={styles.pool}>
    {title}
    <div role="status" aria-live="polite" className={styles.amount}>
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
