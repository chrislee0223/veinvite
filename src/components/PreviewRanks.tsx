'use client';

import {Fragment,useEffect,useLayoutEffect,useState} from 'react';
import {displayB3tr} from '@/lib/rewards/multilevelSharePolicy';
import type {SupportedLocale} from '@/lib/i18n/locales';
import {fill,roundRewardCopy} from '@/lib/i18n/roundRewardCopy';
import {LEADERBOARD_COPY} from '@/lib/i18n/leaderboardCopy';
import {NETWORK_EXPLORE_COPY} from '@/lib/i18n/networkExploreCopy';
import {forgetLeaderboardPlace,leaderboardPlace,visitNetworkFromLeaderboard} from '@/lib/networkVisit';
import {COUNTRY_LEADERBOARD_COPY} from '@/lib/i18n/countryLeaderboardCopy';
import {CommunityTotals} from './CommunityTotals';
import {CountryFlag} from './CountryFlag';
import {InfoCircleIcon} from './InfoCircleIcon';
import {NetworkWalletIdentity} from './NetworkWalletIdentity';
import type {CommunityTotals as Totals} from '@/lib/rewards/communityTotals';
import {countryFlagAssetUrl,normalizeIsoCountryCode} from '@/lib/countryCodes';
import {keptPanel,panelValid,ranksQuery,warmPanel} from '@/lib/rewards/previewPanelCache';
import {usePreviewPanel} from './usePreviewPanel';
import podium from './PodiumRank.module.css';
import styles from './PreviewRanks.module.css';

type Row={rank:number;id:string;active:number;invited:number;trophy:boolean;pending?:boolean;
  total:string;onboarding:string;activity:string;leader:string};

function countryName(code:string,locale:SupportedLocale){
  if(!/^[A-Z]{2}$/.test(code)||code==='ZZ') return roundRewardCopy(locale).unknown;
  try{return new Intl.DisplayNames([locale==='arz'?'ar':locale==='pcm'?'en':locale],{type:'region'}).of(code)??code;}catch{return code;}
}

type Ranks={rows:Row[];round:number;closes?:string;totals?:Totals};
type View={country:boolean;all:boolean;sort:string;page:number};
type Shown={view:View;data:Ranks};

export function PreviewRanks({locale,wallet}:{locale:SupportedLocale;wallet?:string|null}){
  const t=roundRewardCopy(locale);
  // The all-time table shows one amount. Where it came from opens under the row that is pressed.
  const parts={onboarding:t.colOnboarding,activity:t.colActive,leader:t.colLeader};
  const [open,setOpen]=useState('');
  // What was asked for. The table keeps the last answer, with its own columns, until the next one is here.
  const [asked,setAsked]=useState<View>(()=>(leaderboardPlace()?.view as View|undefined)??{country:false,all:false,sort:'total',page:0});
  // Back from somebody's network: the same table at the same height.
  useLayoutEffect(()=>{const place=leaderboardPlace();if(place) window.scrollTo(0,place.scroll);},[]);
  useEffect(()=>{const timer=setTimeout(forgetLeaderboardPlace);return ()=>clearTimeout(timer);},[]);
  const [held,setHeld]=useState<Shown|null>(null);
  const [about,setAbout]=useState(false);
  const answer=usePreviewPanel<Ranks>(ranksQuery(asked.country,asked.all,asked.sort,asked.page))?.data;
  useEffect(()=>{if(answer) setHeld({view:asked,data:answer});},[answer,asked]);
  const shown=answer?{view:asked,data:answer}:answer===undefined&&held&&panelValid(held.data)?held:null;
  const data=answer===null?null:shown?.data;
  const {country,all,sort,page}=shown?.view??asked;
  const ask=(next:Partial<View>)=>setAsked({...asked,page:0,...next});
  // The other three tables are asked for ahead, so that the first press on them does not wait either.
  useEffect(()=>{for(const c of [false,true]) for(const a of [false,true]) void warmPanel(ranksQuery(c,a)).then(()=>{
    // The flags come along, so that the country table opens complete.
    const rows=c?(keptPanel(ranksQuery(c,a))?.data as Ranks|undefined)?.rows:undefined;
    for(const row of rows?.slice(0,12)??[]) {
      const code=normalizeIsoCountryCode(row.id);
      if(code) new Image().src=countryFlagAssetUrl(code);
    }
  });},[]);
  const paid=all&&!country;
  const rows=data?.rows.slice(0,25)??[];
  const more=(data?.rows.length??0)>25;
  // Inviters are ranked by successful invites this round and by reward for all time. Only countries can be reordered.
  const order=country?sort:paid?'total':'invited';
  const ranked=(metric:string)=>order===metric||undefined;
  // No medal without a result, such as a first place shared by zero invites.
  // A country keeps its medal in either order, so that both of its lists look like the inviters' one.
  const result=(r:Row)=>paid?r.total!=='0':r.invited>0||country&&r.active>0;
  const head=(metric:string,text:string)=><th data-ranked={ranked(metric)}>{country?
    <button type="button" aria-pressed={sort===metric} onClick={()=>ask({sort:metric})}>{text}</button>:text}</th>;
  const amount=(wei:string)=>wei==='0'?'–':displayB3tr(wei);
  const visit=(id:string)=>visitNetworkFromLeaderboard(id,asked);
  const seeNetwork=NETWORK_EXPLORE_COPY[locale].openNetwork;
  const totals=data?.totals;
  return <>
  {(totals||data===undefined)&&<CommunityTotals totals={totals} locale={locale}/>}
  <section className={styles.board} data-tab-content aria-label={t.board}>
    <div className={styles.tabs}>{[false,true].map(c=><button type="button" key={String(c)} aria-pressed={asked.country===c}
      onClick={()=>ask({country:c,sort:c?'active':'total'})}>{c?t.countries:t.inviters}</button>)}</div>
    <div className={styles.bar}>
      <span className={styles.what}>{all?t.allResults:data?<>{fill(t.round,data.round)} <small>{t.inProgress}</small></>:''}
        {paid&&rows.length>0&&<button type="button" aria-label={t.colTotal} aria-expanded={about} onClick={()=>setAbout(!about)}><InfoCircleIcon/></button>}</span>
      <div className={styles.period}>{[false,true].map(a=><button type="button" key={String(a)} aria-pressed={asked.all===a}
        onClick={()=>ask({all:a,sort:asked.country?'active':'total'})}>{a?t.allTime:t.thisRound}</button>)}</div>
    </div>
    {paid&&about&&rows.length>0&&<p className={styles.about} role="note">{t.paidNote}</p>}
    {data===null?<p className={styles.state} role="status">{t.ranksWait}</p>:
      !data?<div className={styles.waiting} aria-hidden="true">{[0,1,2,3,4].map(i=><i key={i}/>)}</div>:
      !rows.length?<p className={styles.state}>{t.noResults}</p>:
      <div className={styles.frame} aria-busy={!answer||undefined}><div className={styles.scroll}><table data-paid={paid||undefined} data-people={!country||undefined}><thead><tr>
        <th>{LEADERBOARD_COPY[locale].rank}</th><th><span className={styles.name}>{country?COUNTRY_LEADERBOARD_COPY[locale].country:LEADERBOARD_COPY[locale].wallet}</span></th>
        {paid&&head('total',t.colTotal+' (B3TR)')}
        {head('invited',country?t.colNewUsers:t.colInvited)}
        {head('active',t.colActiveUsers)}
      </tr></thead><tbody>{rows.map(r=><Fragment key={r.id}><tr data-me={!country&&r.id.toLowerCase()===wallet?.toLowerCase()||undefined} data-open={paid&&open===r.id||undefined}
        onClick={country?undefined:paid?()=>setOpen(open===r.id?'':r.id):()=>visit(r.id)}>
        <td><b className={podium.rank+' '+podium.laurel} data-rank={r.rank<=3&&result(r)?r.rank:undefined}>{r.rank}</b></td>
        <td>{country?<span className={styles.who}><CountryFlag countryCode={r.id}/><span className={styles.country}>{countryName(r.id,locale)}</span></span>:
          <button type="button" className={styles.who} title={seeNetwork} onClick={e=>{e.stopPropagation();visit(r.id);}}>
            <NetworkWalletIdentity address={r.id} size={24}/>{r.trophy&&<span role="img" aria-label={t.trophy}>🏆</span>}</button>}</td>
        {paid&&<td data-ranked><button type="button" aria-expanded={open===r.id}>{amount(r.total)}</button>
          {r.pending&&<small>{t.provisional}</small>}</td>}
        <td data-ranked={ranked('invited')}>{r.invited}</td><td data-ranked={ranked('active')}>{r.active}</td>
      </tr>{paid&&open===r.id&&<tr className={styles.parts}><td colSpan={5}><dl>{(Object.keys(parts) as (keyof typeof parts)[]).map(k=>
        <div key={k}><dt>{parts[k]}</dt><dd>{amount(r[k])}{r[k]!=='0'&&<small> B3TR</small>}</dd></div>)}</dl>
          <button type="button" className={styles.visit} onClick={()=>visit(r.id)}>{seeNetwork}</button></td></tr>}</Fragment>)}</tbody></table></div></div>}
    {(page>0||more)&&<div className={styles.pager}>
      <button type="button" disabled={!page} onClick={()=>ask({sort,page:page-1})}>{t.previous}</button>
      <button type="button" disabled={!more} onClick={()=>ask({sort,page:page+1})}>{t.next}</button></div>}
    {!country&&rows.some(r=>r.pending||r.trophy)&&<div className={styles.notes}>
        {rows.some(r=>r.pending)&&<p>{t.provisionalNote}</p>}
        {rows.some(r=>r.trophy)&&<p>🏆 {t.trophy}</p>}
    </div>}
  </section></>;
}
