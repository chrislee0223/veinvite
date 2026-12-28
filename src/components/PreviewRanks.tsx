'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {getVeChainExplorerAddressUrl} from '@/lib/vechainExplorer';
import {displayB3tr} from '@/lib/rewards/multilevelSharePolicy';
import {rewardNetwork} from '@/lib/rewards/roundRewardNetwork';
import type {SupportedLocale} from '@/lib/i18n/locales';
import {fill,roundRewardCopy} from '@/lib/i18n/roundRewardCopy';
import {LEADERBOARD_COPY} from '@/lib/i18n/leaderboardCopy';
import {COUNTRY_LEADERBOARD_COPY} from '@/lib/i18n/countryLeaderboardCopy';
import {CountryFlag} from './CountryFlag';
import {InfoCircleIcon} from './InfoCircleIcon';
import {NetworkWalletIdentity} from './NetworkWalletIdentity';
import {ranksQuery,warmPanel} from '@/lib/rewards/previewPanelCache';
import {usePreviewPanel} from './usePreviewPanel';
import podium from './PodiumRank.module.css';
import styles from './PreviewRanks.module.css';

type Row={rank:number;id:string;active:number;invited:number;trophy:boolean;pending?:boolean;
  total:string;onboarding:string;activity:string;leader:string};
const amounts=['total','onboarding','activity','leader'] as const;

function countryName(code:string,locale:SupportedLocale){
  if(!/^[A-Z]{2}$/.test(code)||code==='ZZ') return roundRewardCopy(locale).unknown;
  try{return new Intl.DisplayNames([locale==='arz'?'ar':locale==='pcm'?'en':locale],{type:'region'}).of(code)??code;}catch{return code;}
}

type Ranks={rows:Row[];round:number};
type View={country:boolean;all:boolean;sort:string;page:number};
type Shown={view:View;data:Ranks};

export function PreviewRanks({locale,wallet}:{locale:SupportedLocale;wallet?:string|null}){
  const t=roundRewardCopy(locale);
  // Short names keep the first two amounts whole on a phone.
  const rewards={total:t.colTotal+' (B3TR)',onboarding:t.colOnboarding,activity:t.colActive,leader:t.colLeader};
  // What was asked for. The table keeps the last answer, with its own columns, until the next one is here.
  const [asked,setAsked]=useState<View>({country:false,all:false,sort:'total',page:0});
  const [held,setHeld]=useState<Shown|null>(null);
  const [about,setAbout]=useState(false);
  const answer=usePreviewPanel<Ranks>(ranksQuery(asked.country,asked.all,asked.sort,asked.page))?.data;
  useEffect(()=>{if(answer) setHeld({view:asked,data:answer});},[answer,asked]);
  const shown=answer?{view:asked,data:answer}:answer===undefined?held:null;
  const data=answer===null?null:shown?.data;
  const {country,all,sort,page}=shown?.view??asked;
  const ask=(next:Partial<View>)=>setAsked({...asked,page:0,...next});
  // The other three tables are asked for ahead, so that the first press on them does not wait either.
  useEffect(()=>{for(const c of [false,true]) for(const a of [false,true]) void warmPanel(ranksQuery(c,a));},[]);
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
    <button type="button" aria-pressed={sort===metric} onClick={()=>ask({sort:metric})}>{text}</button>:text}</th>;
  return <section className={styles.board} data-tab-content aria-label={t.board}>
    <div className={styles.tabs}>{[false,true].map(c=><button type="button" key={String(c)} aria-pressed={asked.country===c}
      onClick={()=>ask({country:c,sort:c?'active':'total'})}>{c?t.countries:t.inviters}</button>)}</div>
    <div className={styles.bar}>
      <span>{all?t.allResults:data?<>{fill(t.round,data.round)} <small>{t.inProgress}</small></>:''}</span>
      <div className={styles.period}>{[false,true].map(a=><button type="button" key={String(a)} aria-pressed={asked.all===a}
        onClick={()=>ask({all:a,sort:asked.country?'active':'total'})}>{a?t.allTime:t.thisRound}</button>)}</div>
    </div>
    {data===null?<p className={styles.state} role="status">{t.ranksWait}</p>:
      !data?<div className={styles.waiting} aria-hidden="true">{[0,1,2,3,4].map(i=><i key={i}/>)}</div>:
      !rows.length?<p className={styles.state}>{t.noResults}</p>:
      <div className={styles.frame} aria-busy={!answer||undefined} data-more={hidden||undefined}><div className={styles.scroll} ref={table} onScroll={measure}><table data-paid={paid||undefined}><thead><tr>
        <th>{LEADERBOARD_COPY[locale].rank}</th><th><span className={styles.name}>{country?COUNTRY_LEADERBOARD_COPY[locale].country:LEADERBOARD_COPY[locale].wallet}</span></th>
        {paid&&amounts.map(k=>head(k,rewards[k]))}
        {head('invited',country?t.colNewUsers:t.colInvited)}
        {head('active',t.colActiveUsers)}
      </tr></thead><tbody>{rows.map(r=><tr key={r.id}
        data-me={!country&&r.id.toLowerCase()===wallet?.toLowerCase()||undefined}>
        <td><b className={podium.rank+' '+podium.laurel} data-rank={r.rank<=3&&result(r)?r.rank:undefined}>{r.rank}</b></td>
        <td>{country?<span className={styles.who}><CountryFlag countryCode={r.id}/><span className={styles.country}>{countryName(r.id,locale)}</span></span>:
          <a className={styles.who} href={getVeChainExplorerAddressUrl(r.id,rewardNetwork)} target="_blank" rel="noreferrer" title={r.id}>
            <NetworkWalletIdentity address={r.id} size={24}/>{r.trophy&&<span role="img" aria-label={t.trophy}>🏆</span>}</a>}</td>
        {paid&&amounts.map(k=><td key={k} data-ranked={ranked(k)||undefined}>{r[k]==='0'?'–':displayB3tr(r[k])}
          {k==='total'&&r.pending&&<small>{t.provisional}</small>}</td>)}
        <td data-ranked={ranked('invited')||undefined}>{r.invited}</td><td data-ranked={ranked('active')||undefined}>{r.active}</td>
      </tr>)}</tbody></table></div></div>}
    {(page>0||more)&&<div className={styles.pager}>
      <button type="button" disabled={!page} onClick={()=>ask({sort,page:page-1})}>{t.previous}</button>
      <button type="button" disabled={!more} onClick={()=>ask({sort,page:page+1})}>{t.next}</button></div>}
    {rows.length>0&&!country&&<div className={styles.notes}>
      <div>
        {!paid&&<p>{t.roundNote}</p>}
        {paid&&rows.some(r=>r.pending)&&<p>{t.provisionalNote}</p>}
        {rows.some(r=>r.trophy)&&<p>🏆 {t.trophy}</p>}
        {paid&&about&&<p role="note">{t.paidNote}</p>}
      </div>
      {paid&&<button type="button" aria-label={t.colTotal} aria-expanded={about} onClick={()=>setAbout(!about)}><InfoCircleIcon/></button>}
    </div>}
  </section>;
}
