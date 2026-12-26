'use client';

import styles from './RoundPanels.module.css';
import type {Locale} from '@/lib/i18n/locales';
import {firstRoundCopy} from '@/lib/i18n/firstRoundCopy';
import {b3trText,fill,roundRewardCopy} from '@/lib/i18n/roundRewardCopy';

import {usePreviewPanel,poolMessage,type PoolState} from './usePreviewPanel';
import {basePart} from '@/lib/rewards/multilevelSharePolicy';

type Level={depth:number;total:number;active:number;blocked:number;eligible:number;estimate:string|null};
export function PreviewNetworkStats({wallet,root,locale}:{wallet:string;root:string;locale:Locale}){
  const t=roundRewardCopy(locale);
  const response=usePreviewPanel<{round:number;poolState:PoolState;levels:Level[];qualified:boolean|null;
    /** The first five-level round pays no activity reward, so it has nothing to estimate. */
    sharedBefore?:boolean}>('panel=stats&wallet='+encodeURIComponent(wallet)+'&root='+encodeURIComponent(root));
  const data=response?.data;
  if(!data) return response?.retry?<p role="status">{poolMessage('RETRY',t)}</p>:null;
  const count=(field:'total'|'active'|'blocked'|'eligible')=>data.levels.reduce((a,l)=>a+l[field],0);
  const total=count('total'),active=count('active'),blocked=count('blocked'),eligible=count('eligible');
  const percentage=eligible?Math.round(1000*active/eligible)/10+'%':'—';
  const self=wallet.toLowerCase()===root.toLowerCase()&&data.qualified!==null;
  const known=!data.sharedBefore&&data.poolState==='READY'&&data.levels.length>0&&data.levels.every(l=>
    typeof l.estimate==='string'&&/^(0|[1-9]\d{0,77})$/.test(l.estimate));
  const estimate=known?data.levels.reduce((a,l)=>a+BigInt(basePart(l.estimate!)),0n):null;
  const counts=[[t.total,total],[t.eligible,total-blocked],[t.activeUsers,active],
    [t.rate,percentage],[t.blocked,blocked]];
  return <details className={styles.stats}>
    <summary>
      <span className={styles.statsTitle}>{fill(t.round,data.round)+' · '+t.levels}</span>
      <dl className={styles.counts}>{counts.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {self&&(data.sharedBefore?<div className={styles.mine}><span>{firstRoundCopy(locale)}</span></div>:<div className={styles.mine}><span>{!data.qualified?'🔒 ':''}{t.estimate}</span>
        <b>{estimate===null?poolMessage(response?.retry?'RETRY':data.poolState,t):b3trText(locale,String(estimate))}</b></div>)}
    </summary>
    {data.levels.map(l=><div key={l.depth} className={styles.level}><b>{fill(t.level,l.depth)}</b>
      <span>{t.activeUsers} {l.active}/{l.total}</span>
      <span>{self&&known&&l.estimate!==null?b3trText(locale,basePart(l.estimate)):''}</span></div>)}
    {self&&!data.sharedBefore&&!data.qualified&&<p>{t.unlockHint}</p>}
    {total-blocked>eligible&&<p>{t.rateHint}</p>}
    {self&&!data.sharedBefore&&<small>{t.estimateHint}</small>}
  </details>;
}
