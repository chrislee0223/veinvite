'use client';
import {useEffect,useState} from 'react';
import {keptPanel,panelValid,paidRanksRecheck,readPanel,type Panel,type PoolState} from '@/lib/rewards/previewPanelCache';
import type {RoundRewardCopy} from '@/lib/i18n/roundReward/types';

export type {PoolState};
export function poolMessage(state:PoolState|undefined,t:RoundRewardCopy){
  if(state==='DELAYED') return t.poolDelayed;
  if(state==='RETRY') return t.poolRetry;
  return t.poolChecking;
}

type Result<T>={query:string;data:T|null;retry:boolean};

const last=<T extends Panel>(query:string):Result<T>|undefined=>{
  const kept=keptPanel(query);
  return kept&&{query,data:kept.data as T,retry:false};
};

// Never carry a previous round's total across the boundary, even if the next request stalls.
export function usePreviewPanel<T extends Panel>(query:string,fixture?:T){
  const [result,setResult]=useState<Result<T>|undefined>(()=>fixture?undefined:last<T>(query));
  useEffect(()=>{
    if(fixture) return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let boundary:ReturnType<typeof setTimeout>|undefined;
    let reading=false;
    let stopped=false;
    let latest:T|undefined;
    const isPool=query==='panel=pool';
    const stats=query.startsWith('panel=stats&');
    const nowValid=()=>latest&&panelValid(latest);
    const expire=()=>{
      if(stopped) return;
      latest=undefined;
      setResult({query,data:null,retry:false});
      clearTimeout(timer);clearTimeout(boundary);
      void load();
    };
    /** Shows an answer and says how long it may stand. */
    const show=(data:T)=>{
      latest=data;
      setResult({query,data,retry:false});
      clearTimeout(boundary);
      if(data.closes) boundary=setTimeout(expire,Math.min(2147483647,Date.parse(data.closes)-Date.now()));
      const state=isPool?data.state:data.poolState;
      // Paid rewards reach the all-time ranking at once. Everything else is refreshed about every 30 minutes.
      return (isPool||stats)&&state!=='READY'?15000:query.includes('all=1')?60000:1800000;
    };
    async function load(followingUp=false){
      if(stopped||reading||document.hidden) return;
      clearTimeout(timer);
      reading=true;
      let delay=isPool||stats?15000:60000;
      let followup=false;
      try {
        const data=await readPanel(query) as T;
        if(stopped) return;
        delay=show(data);
        const recheck=paidRanksRecheck(query,keptPanel(query),followingUp);
        if(recheck!==null&&recheck<delay) {delay=recheck;followup=true;}
      } catch {
        if(!stopped) setResult({query,data:nowValid()?latest!:null,retry:true});
      } finally {
        reading=false;
        if(!stopped&&!document.hidden) timer=setTimeout(()=>void load(followup),delay);
      }
    }
    function visibility(){
      clearTimeout(timer);
      if(document.hidden) return;
      if(latest&&!nowValid()) expire();
      else void load();
    }
    const kept=keptPanel(query);
    const delay=kept?show(kept.data as T):0;
    if(kept?.fresh) {
      const recheck=paidRanksRecheck(query,kept,false,true);
      timer=setTimeout(()=>void load(recheck!==null),recheck??delay);
    }
    else void load();
    document.addEventListener('visibilitychange',visibility);
    return ()=>{
      stopped=true;clearTimeout(timer);clearTimeout(boundary);
      document.removeEventListener('visibilitychange',visibility);
    };
  },[query,fixture]);
  if(fixture) return {data:fixture,retry:false};
  // A changed question is answered from memory in the same frame, not one frame later.
  return result?.query===query?result:last<T>(query);
}
