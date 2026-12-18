'use client';
import {useEffect,useState} from 'react';
import {categories,labels,displayB3tr} from '@/lib/rewards/multilevelSharePolicy';

type Pool={round:number;pool:string;successes:number;closes:string};
export function PreviewRoundPool({korean,fixture,onTab}:{korean:boolean;fixture?:Pool;onTab?:(tab:"guide"|"leaderboard")=>void}) {
  const [pool,setPool]=useState<Pool|undefined>(fixture);
  useEffect(()=>{
    if(fixture) return;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>,loading=false;
    async function refresh(){
      if(loading||document.hidden) return;
      loading=true;
      clearTimeout(timer);
      let interval=60000;
      try {
        const r=await fetch('/api/rewards/multilevel/claims?panel=pool',{signal:controller.signal,cache:'no-store'});
        if(!r.ok) throw new Error();
        const fresh:Pool=await r.json();
        const left=Date.parse(fresh.closes)-Date.now();
        if(!Number.isSafeInteger(fresh.round)||!/^\d+$/.test(fresh.pool)||!(left>0)) throw new Error();
        if(!controller.signal.aborted) setPool(fresh);
        interval=Math.min(left,1800000);
      } catch {
        if(!controller.signal.aborted) setPool(old=>old&&Date.parse(old.closes)>Date.now()?old:undefined);
      } finally {
        loading=false;
        if(!controller.signal.aborted) timer=setTimeout(refresh,Math.max(1000,interval));
      }
    }
    void refresh();
    document.addEventListener('visibilitychange',refresh);
    return ()=>{controller.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',refresh);};
  },[fixture]);
  const details=korean?
    ['초대한 친구가 미션을 완료하면 받아요.','초대한 친구들과 내가 VeBetter에서 활동하고 투표하면 받아요.','이번 라운드에 가장 많은 친구를 초대하면 받아요.']:
    ['Earn when invited friends finish their missions.','Earn when you and friends in your network use VeBetter and vote.','Earn for the most successful new invites this round.'];
  return <section aria-label={korean?'이번 라운드 보상 풀':'Round reward pool'}
    style={{width:'100%',padding:'18px 16px',borderRadius:20,background:'linear-gradient(135deg,#0a3346,#102137)',color:'#f2faff',boxSizing:'border-box',marginBlock:12}}>
    <span style={{fontSize:13,color:'#a6e8db'}}>{korean?'이번 라운드 보상 풀':'Round reward pool'}{pool?' · '+pool.round:''}</span>
    <div style={{fontSize:24,fontWeight:700,marginBlock:'8px 16px',overflowWrap:'anywhere'}}>
      {pool?displayB3tr(pool.pool)+' B3TR':(korean?'확인 중':'Checking')}</div>
    {categories.map((key,i)=>{
      const percent=[60,30,10][i];
      return <details name="reward-category" key={key} style={{paddingBlock:10,borderTop:'1px solid #ffffff25'}}>
        <summary style={{cursor:'pointer',fontSize:14}}>
          {labels[key][korean?1:0]} · {percent}%{' '}
          <strong style={{float:'right'}}>{pool?displayB3tr(String(BigInt(pool.pool)*BigInt(percent)/100n))+' B3TR':'…'}</strong>
        </summary>
        <p style={{fontSize:13,color:'#b8cdda'}}>{details[i]}</p>
        {pool&&i===0&&pool.successes>0&&<small>{korean?'직접 초대 1명당 예상 보상':'Estimated per direct invite'} · {displayB3tr(String(BigInt(pool.pool)*60n/100n/BigInt(pool.successes)*70n/100n))} B3TR</small>}
        {i>0&&onTab&&<button onClick={()=>onTab(i===1?'guide':'leaderboard')}>{i===1?(korean?'내 네트워크 확인하기':'My network'):(korean?'이번 라운드 순위 확인하기':'Round rankings')}</button>}
      </details>;
    })}
  </section>;
}
