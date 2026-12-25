'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {getVeChainExplorerAddressUrl} from '@/lib/vechainExplorer';
import {displayB3tr} from '@/lib/rewards/multilevelSharePolicy';
import {rewardNetwork} from '@/lib/rewards/roundRewardNetwork';
import {CountryFlag} from './CountryFlag';
import {NetworkWalletIdentity} from './NetworkWalletIdentity';
import {usePreviewPanel} from './usePreviewPanel';
import podium from './PodiumRank.module.css';
import styles from './PreviewRanks.module.css';

type Row={rank:number;id:string;active:number;invited:number;trophy:boolean;pending?:boolean;
  total:string;onboarding:string;activity:string;leader:string};
// Short names keep the first two amounts whole on a phone.
const rewards={total:['Total','총보상'],onboarding:['New invites','신규 초대'],
  activity:['Activity','친구 활동'],leader:['Leader','리더']};
const amounts=['total','onboarding','activity','leader'] as const;

function countryName(code:string,ko:boolean){
  if(!/^[A-Z]{2}$/.test(code)||code==='ZZ') return ko?'알 수 없음':'Unknown';
  try{return new Intl.DisplayNames([ko?'ko':'en'],{type:'region'}).of(code)??code;}catch{return code;}
}

export function PreviewRanks({ko,wallet}:{ko:boolean;wallet?:string|null}){
  const [country,setCountry]=useState(false);
  const [all,setAll]=useState(false);
  const [sort,setSort]=useState('total');
  const [page,setPage]=useState(0);
  const data=usePreviewPanel<{rows:Row[];round:number}>('panel=ranks&country='+Number(country)+'&all='+Number(all)+'&sort='+sort+'&page='+page)?.data;
  const change=(metric:string)=>{setSort(metric);setPage(0);};
  const paid=all&&!country;
  const rows=data?.rows.slice(0,25)??[];
  const more=(data?.rows.length??0)>25;
  // Fade the edge only while more columns are waiting there.
  const table=useRef<HTMLDivElement>(null);
  const [hidden,setHidden]=useState(false);
  const measure=useCallback(()=>{const el=table.current;
    setHidden(!!el&&el.scrollWidth-el.clientWidth-Math.abs(el.scrollLeft)>4);},[]);
  useEffect(()=>{measure();addEventListener('resize',measure);return ()=>removeEventListener('resize',measure);},[measure,data,paid]);
  // This round's inviters are always ranked by successful invites. Every other view follows the chosen column.
  const ranked=(metric:string)=>all||country?sort===metric:metric==='invited';
  // No medal colour without a result, such as a first place shared by zero invites.
  const result=(r:Row)=>country?r[sort==='invited'?'invited':'active']>0:all?r[sort as typeof amounts[number]]!=='0':r.invited>0;
  const head=(metric:string,text:string)=><th key={metric} data-ranked={ranked(metric)||undefined}>{paid&&metric in rewards||country?
    <button type="button" aria-pressed={sort===metric} onClick={()=>change(metric)}>{text}</button>:text}</th>;
  return <section className={styles.board} aria-label={ko?'리더보드':'Leaderboard'}>
    <div className={styles.tabs}>{[false,true].map(c=><button type="button" key={String(c)} aria-pressed={country===c}
      onClick={()=>{setCountry(c);change(c?'active':'total');}}>{c?(ko?'국가별':'Countries'):(ko?'초대자':'Inviters')}</button>)}</div>
    <div className={styles.bar}>
      <span>{all?(ko?'누적 기록':'All results'):data?<>{ko?data.round+'라운드':'Round '+data.round} <small>{ko?'진행 중':'In progress'}</small></>:''}</span>
      <div className={styles.period}>{[false,true].map(a=><button type="button" key={String(a)} aria-pressed={all===a}
        onClick={()=>{setAll(a);change(country?'active':'total');}}>{a?(ko?'전체 기간':'All time'):(ko?'이번 라운드':'This round')}</button>)}</div>
    </div>
    {!data?<p className={styles.state} role="status">{data===null?(ko?'순위를 확인하고 있어요. 잠시 후 자동으로 다시 불러올게요.':'Checking rankings. This will refresh automatically.'):'…'}</p>:
      !rows.length?<p className={styles.state}>{ko?'아직 실적이 없어요.':'No results yet.'}</p>:
      <div className={styles.frame} data-more={hidden||undefined}><div className={styles.scroll} ref={table} onScroll={measure}><table><thead><tr>
        <th>{ko?'순위':'Rank'}</th><th>{country?(ko?'국가':'Country'):(ko?'초대자':'Inviter')}</th>
        {paid&&amounts.map(k=>head(k,rewards[k][ko?1:0]))}
        {head('invited',country?(ko?'신규 유저':'New users'):(ko?'초대 성공':'Invites'))}
        {head('active',ko?'활동 유저':'Active')}
      </tr></thead><tbody>{rows.map(r=><tr key={r.id}
        data-me={!country&&r.id.toLowerCase()===wallet?.toLowerCase()||undefined}>
        <td><b className={podium.rank+(country?'':' '+podium.laurel)} data-rank={r.rank<=3&&result(r)?r.rank:undefined}>{r.rank}</b></td>
        <td>{country?<span className={styles.who}><CountryFlag countryCode={r.id}/>{countryName(r.id,ko)}</span>:
          <a className={styles.who} href={getVeChainExplorerAddressUrl(r.id,rewardNetwork)} target="_blank" rel="noreferrer" title={r.id}>
            <NetworkWalletIdentity address={r.id} size={24}/>{r.trophy&&<span role="img" aria-label={ko?'지난 라운드 리더 보상':'Last round’s leader'}>🏆</span>}</a>}</td>
        {paid&&amounts.map(k=><td key={k} data-ranked={ranked(k)||undefined}>{r[k]==='0'?'–':displayB3tr(r[k])}
          {k==='total'&&r.pending&&<small>{ko?'잠정':'Provisional'}</small>}</td>)}
        <td data-ranked={ranked('invited')||undefined}>{r.invited}</td><td data-ranked={ranked('active')||undefined}>{r.active}</td>
      </tr>)}</tbody></table></div></div>}
    {(page>0||more)&&<div className={styles.pager}>
      <button type="button" disabled={!page} onClick={()=>setPage(page-1)}>{ko?'이전':'Previous'}</button>
      <button type="button" disabled={!more} onClick={()=>setPage(page+1)}>{ko?'다음':'Next'}</button></div>}
    {rows.length>0&&!country&&<div className={styles.notes}>
      <p>{paid?(ko?'단위 B3TR · 실제로 지급된 기본 보상만 더해요. X 공유 보상은 포함하지 않아요.':'In B3TR · Base rewards actually paid. X share rewards are not included.'):
        (ko?'신규 초대 성공이 많은 순서예요. 라운드가 끝나고 검증을 거쳐 확정돼요.':'Ordered by successful new invites. Final after the round is verified.')}</p>
      {paid&&rows.some(r=>r.pending)&&<p>{ko?'잠정: 지급은 확인됐고 최종 확정을 기다리는 금액이 들어 있어요.':'Provisional: includes a paid reward that is waiting for final confirmation.'}</p>}
      {rows.some(r=>r.trophy)&&<p>{ko?'🏆 지난 라운드 리더 보상을 받은 초대자예요.':'🏆 Earned the leader reward last round.'}</p>}
    </div>}
  </section>;
}
