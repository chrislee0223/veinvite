'use client';

import {getVeChainExplorerAddressUrl} from '@/lib/vechainExplorer';
import {useState} from 'react';
import {displayB3tr} from '@/lib/rewards/multilevelSharePolicy';

import {usePreviewPanel,poolMessage,type PoolState} from './usePreviewPanel';

type RankRow={rank:number;id:string;active:number;invited:number;trophy:boolean;
  total:string;onboarding:string;activity:string;leader:string};
const names={total:['Total','총보상'],onboarding:['New invite','신규 초대'],activity:['Friend activity','친구 활동'],leader:['Leader','리더']};
const amounts=['total','onboarding','activity','leader'] as const;
export function PreviewRanks({ko}:{ko:boolean}){
  const [country,setCountry]=useState(false);
  const [all,setAll]=useState(false);
  const [sort,setSort]=useState('total');
  const [page,setPage]=useState(0);
  const data=usePreviewPanel<{rows:RankRow[];round:number}>('panel=ranks&country='+Number(country)+'&all='+Number(all)+'&sort='+sort+'&page='+page)?.data;
  const change=(metric:string)=>{setSort(metric);setPage(0);};
  return <section className="previewRanks">
    <h2>{ko?'리더보드':'Leaderboard'}{data&&!all?' · '+data.round:''}</h2>
    <div>{[false,true].map(c=><button key={String(c)} aria-pressed={country===c}
      onClick={()=>{setCountry(c);change(c?'active':'total');}}>{c?(ko?'국가별':'Countries'):(ko?'초대자':'Inviters')}</button>)}</div>
    <div>{[false,true].map(a=><button key={String(a)} aria-pressed={all===a}
      onClick={()=>{setAll(a);change(country?'active':'total');}}>{a?(ko?'전체 기간':'All time'):(ko?'이번 라운드':'This round')}</button>)}</div>
    {!all&&!country&&<p>{ko?'신규 초대 성공 순위는 라운드 종료 후 검증을 거쳐 확정돼요.':'Rankings are finalized after the round is verified.'}</p>}
    {!data?<p role="status">{data===null?(ko?'순위를 확인하고 있어요. 잠시 후 자동으로 다시 불러올게요.':'Checking rankings. This will refresh automatically.'):'…'}</p>:
      !data.rows.length?<p>{ko?'아직 실적이 없어요.':'No results yet.'}</p>:
      <div style={{overflowX:'auto'}}><table><thead><tr>
        <th>#</th><th>{country?(ko?'국가':'Country'):(ko?'초대자':'Inviter')}</th>
        <th>{country?<button aria-pressed={sort==='invited'} onClick={()=>change('invited')}>{ko?'신규 초대':'Invites'}</button>:(ko?'신규 초대':'Invites')}</th>
        <th>{country?<button aria-pressed={sort==='active'} onClick={()=>change('active')}>{ko?'활동 유저':'Active'}</button>:(ko?'활동 유저':'Active')}</th>
        {all&&!country&&amounts.map(k=><th key={k}><button aria-pressed={sort===k} onClick={()=>change(k)}>{names[k][ko?1:0]} · B3TR</button></th>)}
      </tr></thead><tbody>{data.rows.slice(0,25).map(r=><tr key={r.id}>
        <td>{r.rank}</td><td>{country?r.id:<a href={getVeChainExplorerAddressUrl(r.id,'testnet')} target="_blank" rel="noreferrer" title={r.id}>
          {r.trophy?'🏆 ':''}{r.id.slice(0,6)}…{r.id.slice(-4)}</a>}</td>
        <td>{r.invited}</td><td>{r.active}</td>
        {all&&!country&&amounts.map(k=><td key={k}>{displayB3tr(r[k])}</td>)}
      </tr>)}</tbody></table></div>}
    {(page>0||(data?.rows.length??0)>25)&&<div>
      <button disabled={!page} onClick={()=>setPage(page-1)}>{ko?'이전':'Previous'}</button>
      <button disabled={(data?.rows.length??0)<=25} onClick={()=>setPage(page+1)}>{ko?'다음':'Next'}</button></div>}
    <style jsx>{`
      .previewRanks{max-width:100%;width:520px;color:#effaff;background:#102137;border-radius:20px;padding:16px;box-sizing:border-box}
      button{background:#21374a;border:0;color:inherit;border-radius:12px;padding:8px 12px;margin:3px;cursor:pointer}
      button[aria-pressed=true]{background:#a6e8db;color:#103331}
      table{border-collapse:collapse;width:100%;font-size:13px;white-space:nowrap}
      td,th{text-align:right;padding:12px 5px;border-bottom:1px solid #ffffff21}
      td:nth-child(2),th:nth-child(2){position:sticky;left:0;background:#102137;text-align:left}
      a{color:#a6e8db}p{font-size:13px;color:#b8cdda}
    `}</style>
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
  return <details style={{fontSize:13,background:'#102137',padding:12,borderRadius:14,maxHeight:'40%',overflowY:'auto',flexShrink:0}}>
    <summary style={{cursor:'pointer'}}>{ko?'전체':'Total'} {total} · {ko?'유효':'Eligible'} {total-blocked} · {ko?'활동':'Active'} {active} ({percentage}) · {ko?'차단':'Blocked'} {blocked}
      {self&&<div>{!data.qualified?'🔒 ':''}{ko?'예상 친구 활동 보상':'Estimated friend activity reward'} {estimate===null?poolMessage(response?.retry?'RETRY':data.poolState,ko):displayB3tr(String(estimate))+' B3TR'}</div>}
    </summary>
    {self&&!data.qualified&&<p>{ko?'이번 라운드에 dApp 보상을 받고 투표하면 참여할 수 있어요.':'Earn a dApp reward and vote this round to qualify.'}</p>}
    {data.levels.map(l=><p key={l.depth}>{ko?l.depth+'단계':'Level '+l.depth} · {ko?'활동':'Active'} {l.active}/{l.total}
      {self&&known&&l.estimate!==null?' · '+displayB3tr(l.estimate)+' B3TR':''}</p>)}
    {self&&<small>{ko?'예상 보상은 주기적으로 갱신됩니다.':'Estimates update periodically.'}</small>}
  </details>;
}
