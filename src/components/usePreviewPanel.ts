'use client';
import {useEffect,useState} from 'react';

export type PoolState='READY'|'CHECKING'|'RETRY'|'DELAYED';
export function poolMessage(state:PoolState|undefined,ko:boolean){
  if(state==='DELAYED') return ko?'보상 풀 확인 지연 중':'Reward pool confirmation delayed';
  if(state==='RETRY') return ko?'보상 풀 재확인 중':'Rechecking reward pool';
  return ko?'보상 풀 확인 중':'Checking reward pool';
}

type Panel={round:number;closes?:string;poolState?:PoolState;state?:PoolState};
type Result<T>={query:string;data:T|null;retry:boolean};

// Never carry a previous round's total across the boundary, even if the next request stalls.
export function usePreviewPanel<T extends Panel>(query:string,fixture?:T){
  const [result,setResult]=useState<Result<T>>();
  useEffect(()=>{
    if(fixture) return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let boundary:ReturnType<typeof setTimeout>|undefined;
    let request:AbortController|undefined;
    let stopped=false;
    let latest:T|undefined;
    const isPool=query==='panel=pool';
    const stats=query.startsWith('panel=stats&');
    const nowValid=()=>latest&&(!latest.closes||Date.parse(latest.closes)>Date.now());
    const expire=()=>{
      if(stopped) return;
      latest=undefined;
      setResult({query,data:null,retry:false});
      request?.abort();request=undefined;
      clearTimeout(timer);clearTimeout(boundary);
      void load();
    };
    async function load(){
      if(stopped||request||document.hidden) return;
      clearTimeout(timer);
      const controller=new AbortController();
      request=controller;
      const timeout=setTimeout(()=>controller.abort(),8000);
      let delay=isPool||stats?15000:60000;
      try {
        const response=await fetch('/api/rewards/multilevel/claims?'+query,{cache:'no-store',signal:controller.signal});
        if(!response.ok) throw Error('PANEL_UNAVAILABLE');
        const data=await response.json() as T&{pool?:string|null;successes?:number;levels?:unknown[]};
        if(stopped||controller!==request) return;
        const left=data.closes?Date.parse(data.closes)-Date.now():1800000;
        const state=isPool?data.state:data.poolState;
        if(!Number.isSafeInteger(data.round)||data.round<1||!(left>0)||
          ((isPool||stats)&&(!data.closes||!['CHECKING','READY','DELAYED','RETRY'].includes(state??'')))||
          (stats&&(!Array.isArray(data.levels)||
            !data.levels.every(l=>l&&typeof l==='object'&&'depth' in l)))||
          (isPool&&(!Number.isSafeInteger(data.successes)||Number(data.successes)<0||
            (state==='READY'?(typeof data.pool!=='string'||!/^(0|[1-9]\d{0,77})$/.test(data.pool)):data.pool!==null))))
          throw Error('INVALID_PANEL');
        latest=data;
        setResult({query,data,retry:false});
        // Paid rewards reach the all-time ranking at once. Everything else is refreshed about every 30 minutes.
        delay=(isPool||stats)&&state!=='READY'?15000:query.includes('all=1')?60000:1800000;
        clearTimeout(boundary);
        if(data.closes) boundary=setTimeout(expire,Math.min(2147483647,left));
      } catch {
        if(!stopped&&controller===request) setResult({query,data:nowValid()?latest!:null,retry:true});
      } finally {
        clearTimeout(timeout);
        if(controller===request){
          request=undefined;
          if(!stopped&&!document.hidden) timer=setTimeout(load,delay);
        }
      }
    }
    function visibility(){
      clearTimeout(timer);
      if(document.hidden){request?.abort();request=undefined;return}
      if(latest&&!nowValid()) expire();
      else void load();
    }
    void load();
    document.addEventListener('visibilitychange',visibility);
    return ()=>{
      stopped=true;clearTimeout(timer);clearTimeout(boundary);request?.abort();
      document.removeEventListener('visibilitychange',visibility);
    };
  },[query,fixture]);
  return fixture?{data:fixture,retry:false}:result?.query===query?result:undefined;
}
