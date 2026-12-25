'use client';

import styles from './RoundPanels.module.css';
import {displayB3tr} from '@/lib/rewards/multilevelSharePolicy';

import {usePreviewPanel,poolMessage,type PoolState} from './usePreviewPanel';

type Level={depth:number;total:number;active:number;blocked:number;eligible:number;estimate:string|null};
export function PreviewNetworkStats({wallet,root,ko}:{wallet:string;root:string;ko:boolean}){
  const response=usePreviewPanel<{round:number;poolState:PoolState;levels:Level[];qualified:boolean|null}>('panel=stats&wallet='+encodeURIComponent(wallet)+'&root='+encodeURIComponent(root));
  const data=response?.data;
  if(!data) return response?.retry?<p role="status">{poolMessage('RETRY',ko)}</p>:null;
  const count=(field:'total'|'active'|'blocked'|'eligible')=>data.levels.reduce((a,l)=>a+l[field],0);
  const total=count('total'),active=count('active'),blocked=count('blocked'),eligible=count('eligible');
  const percentage=eligible?Math.round(1000*active/eligible)/10+'%':'—';
  const self=wallet.toLowerCase()===root.toLowerCase()&&data.qualified!==null;
  const known=data.poolState==='READY'&&data.levels.length>0&&data.levels.every(l=>
    typeof l.estimate==='string'&&/^(0|[1-9]\d{0,77})$/.test(l.estimate));
  const estimate=known?data.levels.reduce((a,l)=>a+BigInt(l.estimate!),0n):null;
  const counts=[[ko?'전체':'Total',total],[ko?'유효':'Eligible',total-blocked],[ko?'활동':'Active',active],
    [ko?'활동률':'Rate',percentage],[ko?'차단':'Blocked',blocked]];
  return <details className={styles.stats}>
    <summary>
      <span className={styles.statsTitle}>{ko?data.round+'라운드 · 1~5단계':'Round '+data.round+' · Levels 1–5'}</span>
      <dl className={styles.counts}>{counts.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {self&&<div className={styles.mine}><span>{!data.qualified?'🔒 ':''}{ko?'예상 친구 활동 보상':'Estimated friend activity reward'}</span>
        <b>{estimate===null?poolMessage(response?.retry?'RETRY':data.poolState,ko):displayB3tr(String(estimate))+' B3TR'}</b></div>}
    </summary>
    {data.levels.map(l=><div key={l.depth} className={styles.level}><b>{ko?l.depth+'단계':'Level '+l.depth}</b>
      <span>{ko?'활동':'Active'} {l.active}/{l.total}</span>
      <span>{self&&known&&l.estimate!==null?displayB3tr(l.estimate)+' B3TR':''}</span></div>)}
    {self&&!data.qualified&&<p>{ko?'이번 라운드에 dApp 보상을 받고 투표까지 마치면 받을 수 있는 예상액이에요.':'You can earn this after you receive a dApp reward and vote this round.'}</p>}
    {total-blocked>eligible&&<p>{ko?'활동률은 이번 라운드에 새로 들어온 유저를 빼고 계산해요.':'The rate leaves out users who joined this round.'}</p>}
    {self&&<small>{ko?'예상 보상은 주기적으로 갱신됩니다.':'Estimates update periodically.'}</small>}
  </details>;
}
