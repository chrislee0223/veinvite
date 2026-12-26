'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {useVisiblePeriodicRefresh} from './useVisiblePeriodicRefresh';
import {ROUND_REWARDS_CHANGED_EVENT,ROUND_REWARDS_ID,noticeOpen,type RoundNotice} from '@/lib/rewards/roundRewardHistory';

const endpoint='/api/rewards/multilevel/claims';

/** The unclaimed round reward of this wallet. Read from the ledger, never stored as a sent message. */
export function useRoundRewardNotice(wallet:string|null,open:boolean) {
  const active=!!wallet;
  const [held,setHeld]=useState<{wallet:string;notice:RoundNotice|null}|null>(null);
  const [now,setNow]=useState(()=>Date.now());
  const request=useRef<AbortController|null>(null);
  const marked=useRef('');
  // A previous wallet's answer is never shown, even for one render.
  const current=active&&held?.wallet===wallet?held.notice:null;
  const notice=noticeOpen(current,now)?current:null;

  const refresh=useCallback(async()=>{
    request.current?.abort();
    if(!active||!wallet) return;
    const controller=new AbortController();
    request.current=controller;
    try {
      const response=await fetch(endpoint+'?'+new URLSearchParams({wallet,panel:'notice'}),
        {cache:'no-store',signal:controller.signal});
      if(response.status===401||response.status===403) {
        if(!controller.signal.aborted) setHeld(null);
        return;
      }
      if(!response.ok) return;
      const body=await response.json() as {notice:RoundNotice|null};
      if(controller.signal.aborted) return;
      setNow(Date.now());
      setHeld({wallet,notice:body.notice});
    } catch { /* Keep the last known notice. The deadline still removes it. */ }
  },[active,wallet]);

  useEffect(()=>{
    void refresh();
    return ()=>request.current?.abort();
  },[refresh]);
  useVisiblePeriodicRefresh({enabled:active,intervalMs:300000,onRefresh:refresh,
    customWindowEvent:ROUND_REWARDS_CHANGED_EVENT});

  const closes=notice?.closes;
  useEffect(()=>{
    if(!closes) return;
    const timer=setTimeout(()=>setNow(Date.now()),Math.min(86400000,Math.max(0,Date.parse(closes)-Date.now())+50));
    return ()=>clearTimeout(timer);
  },[closes,now]);

  const round=notice?.round;
  const unread=!!notice&&!notice.seen;
  useEffect(()=>{
    const key=wallet+':'+round;
    if(!open||!unread||!wallet||round===undefined||marked.current===key) return;
    marked.current=key;
    setHeld(previous=>previous?.wallet===wallet&&previous.notice?.round===round
      ?{wallet,notice:{...previous.notice,seen:true}}:previous);
    void fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({wallet,component:'SEEN',round})})
      .then(response=>{if(!response.ok) marked.current='';})
      .catch(()=>{marked.current='';});
  },[open,unread,round,wallet]);

  return {notice,unread};
}

const OPEN_EVENT='veinvite-open-round-rewards';
export function openRoundRewards() {window.dispatchEvent(new Event(OPEN_EVENT));}

/** Shows the home tab, then moves to the claim card once it has been rendered. */
export function useOpenRoundRewards(showHome:()=>void) {
  const show=useRef(showHome);
  useEffect(()=>{show.current=showHome;});
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    const go=(left:number)=>{
      const card=document.getElementById(ROUND_REWARDS_ID);
      if(!card) {if(left>0) timer=setTimeout(()=>go(left-1),100); return;}
      card.scrollIntoView({block:'start'});
      card.focus({preventScroll:true});
    };
    const open=()=>{clearTimeout(timer);show.current();timer=setTimeout(()=>go(50),50);};
    window.addEventListener(OPEN_EVENT,open);
    return ()=>{clearTimeout(timer);window.removeEventListener(OPEN_EVENT,open);};
  },[]);
}
