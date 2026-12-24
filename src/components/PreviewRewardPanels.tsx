'use client';

import {getVeChainExplorerAddressUrl} from '@/lib/vechainExplorer';
import {useState} from 'react';
import styles from './RoundPanels.module.css';
import {rewardNetwork} from '@/lib/rewards/roundRewardNetwork';
import {displayB3tr} from '@/lib/rewards/multilevelSharePolicy';

import {usePreviewPanel,poolMessage,type PoolState} from './usePreviewPanel';

type RankRow={rank:number;id:string;active:number;invited:number;trophy:boolean;
  total:string;onboarding:string;activity:string;leader:string};
const names={total:['Total rewards','총보상'],onboarding:['New Invite Rewards','신규 초대 보상'],
  activity:['Friend Activity Rewards','친구 활동 보상'],leader:['Leader Rewards','리더 보상']};
const amounts=['total','onboarding','activity','leader'] as const;
export function PreviewRanks({ko}:{ko:boolean}){
  const [country,setCountry]=useState(false);
  const [all,setAll]=useState(false);
  const [sort,setSort]=useState('total');
  const [page,setPage]=useState(0);
  const data=usePreviewPanel<{rows:RankRow[];round:number}>('panel=ranks&country='+Number(country)+'&all='+Number(all)+'&sort='+sort+'&page='+page)?.data;
  const change=(metric:string)=>{setSort(metric);setPage(0);};
  const paid=all&&!country;
  const head=(metric:'invited'|'active',text:string)=>country?
    <button type="button" aria-pressed={sort===metric} onClick={()=>change(metric)}>{text}</button>:text;
  return <section className={styles.board}>
    <h2>{ko?'리더보드':'Leaderboard'}{data&&!all&&<small>{ko?data.round+'라운드 진행 중':'Round '+data.round+' in progress'}</small>}</h2>
    <div className={styles.tabs}>{[false,true].map(c=><button type="button" key={String(c)} aria-pressed={country===c}
      onClick={()=>{setCountry(c);change(c?'active':'total');}}>{c?(ko?'국가별':'Countries'):(ko?'초대자':'Inviters')}</button>)}</div>
    <div className={styles.tabs}>{[false,true].map(a=><button type="button" key={String(a)} aria-pressed={all===a}
      onClick={()=>{setAll(a);change(country?'active':'total');}}>{a?(ko?'전체 기간':'All time'):(ko?'이번 라운드':'This round')}</button>)}</div>
    {!all&&!country&&<p className={styles.note}>{ko?'신규 초대 성공이 많은 순서예요. 라운드가 끝나고 검증을 거쳐 확정돼요.':'Ordered by successful new invites. Final after the round is verified.'}</p>}
    {paid&&<p className={styles.note}>{ko?'단위 B3TR · 실제로 지급된 기본 보상만 더해요. X 공유 보상은 포함하지 않아요.':'In B3TR · Base rewards actually paid. X share rewards are not included.'}</p>}
    {!data?<p role="status">{data===null?(ko?'순위를 확인하고 있어요. 잠시 후 자동으로 다시 불러올게요.':'Checking rankings. This will refresh automatically.'):'…'}</p>:
      !data.rows.length?<p>{ko?'아직 실적이 없어요.':'No results yet.'}</p>:
      <div className={styles.scroll}><table><thead><tr>
        <th>#</th><th>{country?(ko?'국가':'Country'):(ko?'초대자':'Inviter')}</th>
        {paid&&amounts.map(k=><th key={k}><button type="button" aria-pressed={sort===k} onClick={()=>change(k)}>{names[k][ko?1:0]}</button></th>)}
        <th>{head('invited',country?(ko?'신규 유저':'New users'):(ko?'초대 성공':'Invites'))}</th>
        <th>{head('active',ko?'활동 유저':'Active')}</th>
      </tr></thead><tbody>{data.rows.slice(0,25).map(r=><tr key={r.id}>
        <td>{r.rank}</td><td>{country?r.id:<a href={getVeChainExplorerAddressUrl(r.id,rewardNetwork)} target="_blank" rel="noreferrer" title={r.id}>
          {r.trophy?'🏆 ':''}{r.id.slice(0,6)}…{r.id.slice(-4)}</a>}</td>
        {paid&&amounts.map(k=><td key={k}>{r[k]==='0'?'–':displayB3tr(r[k])}</td>)}
        <td>{r.invited}</td><td>{r.active}</td>
      </tr>)}</tbody></table></div>}
    {(page>0||(data?.rows.length??0)>25)&&<div className={styles.pager}>
      <button type="button" disabled={!page} onClick={()=>setPage(page-1)}>{ko?'이전':'Previous'}</button>
      <button type="button" disabled={(data?.rows.length??0)<=25} onClick={()=>setPage(page+1)}>{ko?'다음':'Next'}</button></div>}
  </section>;
}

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
