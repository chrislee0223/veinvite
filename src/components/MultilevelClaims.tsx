'use client';

import {RewardOffset,WalletRoundCards} from './WalletRoundCards';
import styles from './RoundRewards.module.css';
import {RoundRewardHistory} from './RoundRewardHistory';
import {ROUND_REWARDS_ID} from '@/lib/rewards/roundRewardHistory';
import type {SupportedLocale} from '@/lib/i18n/locales';
import {fill,roundRewardCopy} from '@/lib/i18n/roundRewardCopy';
import {REWARD_OFFSET_COPY} from '@/lib/i18n/rewardOffsetCopy';
import {LEADERBOARD_COPY} from '@/lib/i18n/leaderboardCopy';
import {fetchWithin} from '@/lib/fetchWithin';
import {consumeOffsetRetry,rememberOffset,offsetWei} from '@/lib/rewards/offsetReadState';
import {BOUNDARY_REFRESH_MS} from '@/lib/memberScreenWaits';
import {peekOwnPanel,takeOwnPanel} from '@/lib/homeOwnPanels';
import type {WalletRound} from '@/lib/rewards/multilevelSharePolicy';
import {useEffect, useRef, useState} from 'react';

type Claim = {
  key:string; round:number; category:'onboarding'|'active'|'leader'; level:number;
  base:string; x_share:string; state:string|null;
  x_state:string|null; x_deadline:string|null; x_check_at:string|null; shareUrl:string|null;
  connectUrl:string|null;
};
// The last answer for a wallet, so that coming back to the home tab does not start from an empty place.
// The buttons stay locked until the ledger has been read again, and an answer older than the usual five minutes
// between two reads is not shown.
const KEEP_MS=300000;
let kept:{wallet:string;rounds:WalletRound[];owed:string|null;at:number}|null=null;
let lastKnownOffset:{wallet:string;value:string}|null=null;
const knownOffset=(wallet:string)=>lastKnownOffset?.wallet===wallet?lastKnownOffset.value:lastAnswer(wallet)?.owed;
function lastAnswer(wallet:string) {
  const age=kept?Date.now()-kept.at:-1;
  return kept?.wallet===wallet&&age>=0&&age<KEEP_MS?kept:undefined;
}
type Page={waiting?:number|null;rounds?:WalletRound[];owedWei?:string|null;rows:Claim[];after:string|null};
const endpoint='/api/rewards/multilevel/claims';

function b3tr(wei:string) {
  const digits=wei.padStart(19,'0');
  const fraction=digits.slice(-18).replace(/0+$/,'');
  return BigInt(digits.slice(0,-18)).toString() + (fraction ? '.'+fraction : '');
}

async function readPage(wallet:string, after:string|null, signal?:AbortSignal, payments=false) {
  const query=new URLSearchParams({wallet});
  if (payments) query.set('panel','payments');
  if (after) query.set('after',after);
  const response=await fetchWithin(20000,endpoint+'?'+query,{cache:'no-store',signal});
  if (response.status===401 || response.status===403) throw new Error('SESSION_REQUIRED');
  if (!response.ok) throw new Error('CLAIM_READ_FAILED');
  return await response.json() as Page;
}

export function MultilevelClaims({wallet,locale,onDemand}:{wallet:string;locale:SupportedLocale;onDemand?:(d:{wallet:string;count:number})=>void}) {
  const t=roundRewardCopy(locale);
  // The older per-reward list below exists for testing only and stays in two languages.
  const korean=locale==='ko';
  // An answer that came in while the app was starting is the first read itself, so its buttons work at once.
  const [startup]=useState(()=>({wallet,page:peekOwnPanel<Page>('rounds',wallet)}));
  const first=startup.wallet===wallet?startup.page:null;
  const early=first?.rounds;
  const [rounds,setRounds]=useState<WalletRound[]|undefined>(()=>early??lastAnswer(wallet)?.rounds);
  const offset=useRef({...rememberOffset(null,wallet,offsetWei(first?.owedWei)??knownOffset(wallet),Date.now()),retryAt:null as number|null});
  const [owed,setOwed]=useState(()=>offset.current);
  const [rows,setRows]=useState<Claim[]>([]);
  const [after,setAfter]=useState<string|null>(null);
  const [busy,setBusy]=useState(!early);
  const [failed,setFailed]=useState(false);
  const [reload,setReload]=useState(0);
  const reloadWaiters=useRef<((rounds:WalletRound[]|null)=>void)[]>([]);
  function reloadCards() {
    return new Promise<WalletRound[]|null>(resolve=>{
      reloadWaiters.current.push(resolve);
      setBusy(true);
      setReload(n=>n+1);
    });
  }
  const [ended,setEnded]=useState<number|null>(null);
  const shown=useRef<WalletRound[]|undefined>(rounds);
  const [feedback,setFeedback]=useState<{key:string;message:string}|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    if(lastKnownOffset?.wallet!==wallet) lastKnownOffset=null;
    if(offset.current.wallet!==wallet) {
      offset.current={...rememberOffset(null,wallet,knownOffset(wallet),Date.now()),retryAt:null};
      setOwed(offset.current);
    }
    const waiters=reloadWaiters.current.splice(0);
    const finishReload=(rounds:WalletRound[]|null)=>{for(const resolve of waiters.splice(0)) resolve(rounds);};
    const explicit=waiters.length>0;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let pending=false,unread=false,reading=false,signedOut=false,delay=3000;
    const started=Date.now();
    const stopped=()=>controller.signal.aborted;
    const closed=(row:WalletRound)=>row.state==='OPEN'&&!!row.closes&&Date.parse(row.closes)<=Date.now();
    // The server decides whether a claim is open. The device clock only decides when to ask again.
    function schedule() {
      clearTimeout(timer);
      if(stopped()||document.hidden||signedOut||!(pending||unread||shown.current)) return;
      let wait=300000;
      if(pending||unread||shown.current?.some(row=>closed(row)&&!row.awaitingBoundary)) {
        wait=delay;
        // Someone who just claimed is watching the screen. The payment itself takes about a minute.
        const watching=shown.current?.some(row=>row.state==='RESERVED'&&!row.arrived);
        delay=Math.min(watching&&Date.now()-started<300000?10000:60000,delay*2);
      } else if(shown.current?.some(row=>closed(row)&&row.awaitingBoundary)) {
        wait=BOUNDARY_REFRESH_MS;
      }
      for(const row of shown.current??[]) {
        const left=row.state==='OPEN'&&row.closes?Date.parse(row.closes)-Date.now():0;
        if(left>0) wait=Math.min(wait,left+500);
      }
      if(offset.current.retryAt!==null) wait=Math.min(wait,Math.max(0,offset.current.retryAt-Date.now()));
      timer=setTimeout(()=>void refresh(true),wait);
    }
    async function refresh(background:boolean) {
      if(reading||stopped()) return;
      reading=true;
      offset.current=consumeOffsetRetry(offset.current,Date.now());
      // Only a fresh answer may offer this claim again.
      if(shown.current?.some(row=>closed(row)&&!row.closing&&!row.awaitingBoundary)) {
        shown.current=shown.current.map(row=>closed(row)&&!row.awaitingBoundary?{...row,closing:true}:row);
        setRounds(shown.current);
      }
      let fresh:WalletRound[]|null=null;
      try {
        const page=(background||explicit?null:await takeOwnPanel<Page>('rounds',wallet))??
          await readPage(wallet,null,controller.signal,background||explicit);
        if(stopped()) return;
        if(!background&&explicit&&!Array.isArray(page.rounds)) throw new Error('CLAIM_READ_FAILED');
        fresh=page.rounds??null;
        if(page.waiting!=null) onDemand?.({wallet,count:page.waiting});
        if(page.rounds) {
          const gone=shown.current?.find(row=>row.state==='OPEN'&&!page.rounds!.some(next=>next.round===row.round));
          if(gone) setEnded(gone.round);
          else if(page.rounds.some(row=>row.state==='OPEN')) setEnded(null);
        }
        shown.current=page.rounds;
        offset.current=rememberOffset(offset.current,wallet,page.owedWei,Date.now());
        kept=page.rounds?{wallet,rounds:page.rounds,owed:offset.current.value,at:Date.now()}:null;
        if(offset.current.value!==null) lastKnownOffset={wallet,value:offset.current.value};
        setOwed(offset.current);
        setRounds(page.rounds); setRows(page.rows); setAfter(page.after); setFailed(false);
        unread=false;
        pending=!!page.rounds?.some(row=>row.state==='RESERVED'||
          row.shareResults?.some(share=>share.state==='QUEUED'));
      } catch(error) {
        fresh=null;
        // Preserve the last known status on a transient failure. Never resubmit a claim.
        // A first read that failed is tried again by itself, so a short outage clears without a press.
        if(!stopped()&&!shown.current) unread=true;
        if(!stopped() && (!background||error instanceof Error&&error.message==='SESSION_REQUIRED')) {
          pending=false;
          kept=null;
          signedOut=error instanceof Error&&error.message==='SESSION_REQUIRED';
          if(signedOut) {lastKnownOffset=null;offset.current={wallet,value:null,retryAt:null,retried:false};setOwed(offset.current);}
          setFailed(true);
        }
      } finally {
        reading=false;
        if(!stopped()) {
          if(!background) {setBusy(false);finishReload(fresh);}
          schedule();
        }
      }
    }
    function visibilityChanged() {
      clearTimeout(timer);
      if(!signedOut&&(pending||unread||shown.current)&&!document.hidden) void refresh(true);
    }
    if(!early||reload>0) setBusy(true);
    void refresh(false);
    document.addEventListener('visibilitychange',visibilityChanged);
    return ()=>{
      controller.abort();
      finishReload(null);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',visibilityChanged);
    };
  },[wallet,reload,onDemand,early]);

  async function more() {
    setBusy(true);
    try {
      const page=await readPage(wallet,after);
      setRows(previous=>[...previous,...page.rows]); setAfter(page.after);
    } catch {setFailed(true);} finally {setBusy(false);}
  }
  async function claim(key:string,component:'BASE'|'X',postUrl?:string) {
    setBusy(true);
    setFeedback(null);
    try {
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({wallet,entitlementKey:key,component,postUrl})});
      if (!response.ok) {
        const error=await response.json().catch(()=>null);
        const message=error?.result==='INVALID_POST'
          ? (korean?'연결된 X 계정의 원본 게시물과 공유 링크를 확인해 주세요.':'Check the original post, linked account and share link.')
          : error?.result==='EXPIRED'
            ? (korean?'공유 기한이 지났습니다.':'The sharing window has closed.')
            : (korean?'처리하지 못했습니다. 잠시 후 다시 확인해 주세요.':'Unable to process this request. Please retry.');
        setFeedback({key,message});
        setBusy(false);
        return;
      }
      // Read the ledger again, including when another tab submitted first.
      setReload(previous=>previous+1);
    } catch {setFailed(true); setBusy(false);}
  }
  if (failed) return <div className={styles.root}><article>
    <p role="status">{t.unavailable}</p>
    <button type="button" disabled={busy} onClick={()=>setReload(x=>x+1)}>{LEADERBOARD_COPY[locale].retry}</button>
  </article></div>;
  if (rounds) return <div id={ROUND_REWARDS_ID} tabIndex={-1} className={styles.root}>
    {ended!==null&&<p role="status">{fill(t.ended,ended)}</p>}
    {rounds.length>0&&<WalletRoundCards key={'cards:'+wallet} rows={rounds} locale={locale} wallet={wallet} busy={busy} reload={reloadCards}/>}
    {owed.wallet===wallet&&owed.value!==null&&BigInt(owed.value)>0n&&<article className={styles.owed}>
      <RewardOffset locale={locale} wei={owed.value} note={REWARD_OFFSET_COPY[locale].note}/>
    </article>}
    <RoundRewardHistory key={wallet} wallet={wallet} locale={locale} version={JSON.stringify(rounds.map(row=>
      [row.round,row.state,row.shareResults?.map(share=>share.state)]))}/>
  </div>;
  if (!rows.length) return null;
  const labels=korean ? {onboarding:'신규 초대',active:'활동',leader:'리더'} :
    {onboarding:'Onboarding',active:'Activity',leader:'Leader'};
  return <section aria-label={korean?'5단계 보상':'Five-level rewards'} style={{overflowWrap:'anywhere'}}>
    <h2>{korean?'5단계 보상 · 테스트넷':'Five-level rewards · Testnet'}</h2>
    {rows.map(row=><div key={row.key}>
      <strong>{korean?'라운드':'Round'} {row.round} · {labels[row.category]} {row.level>0 && (korean?row.level+'단계':'L'+row.level)}</strong>
      <p>{korean?'기본 보상':'Base reward'} {b3tr(row.base)} B3TR · {korean?'X 공유 몫':'X share'} {b3tr(row.x_share)} B3TR</p>
      {row.state===null ? <button type="button" disabled={busy} onClick={()=>claim(row.key,'BASE')}>{korean?'기본 보상 수령 신청':'Claim base reward'}</button>
        : <span>{({CONFIRMED:korean?'지급 완료':'Confirmed',EXPIRED:korean?'만료':'Expired',
          HELD_FOR_REVIEW:korean?'검토 중':'Under review',SUBMITTED:korean?'송금 확인 중':'Awaiting confirmation',
          READY:korean?'수령 신청 접수':'Claim requested',RESERVED:korean?'예약됨':'Reserved'} as Record<string,string>)[row.state] ?? (korean?'상태 확인 중':'Checking status')}</span>}
      {row.x_state==='OFFERED' && row.x_deadline && (
        <div>
          <p>{korean?'X 게시물 등록 기한':'Submit your X post by'} {new Date(row.x_deadline).toLocaleString()}</p>
          {row.shareUrl ? <form onSubmit={event=>{
            event.preventDefault();
            void claim(row.key,'X',String(new FormData(event.currentTarget).get('postUrl')));
          }}>
            <label>{korean?'공유할 링크':'Link to share'}<input style={{display:'block',width:'100%'}} readOnly value={row.shareUrl} onFocus={event=>event.target.select()} /></label>
            <label>{korean?'X 게시물 주소':'X post URL'}<input style={{display:'block',width:'100%'}} name="postUrl" required type="url" maxLength={2048} placeholder="https://x.com/…" /></label>
            <button type="submit" disabled={busy}>{korean?'게시물 등록':'Submit post'}</button>
          </form> : row.connectUrl
            ? <a href={row.connectUrl}>{korean?'X 계정 연결':'Connect X account'}</a>
            : <p>{korean?'연결된 X 계정과 활성 초대 링크가 필요합니다.':'A linked X account and active referral link are required.'}</p>}
        </div>
      )}
      {row.x_state==='HOLDING' && row.x_check_at && <p>
        {korean?'X 게시물 재확인 가능 시각':'Recheck your X post after'} {new Date(row.x_check_at).toLocaleString()}
        <button type="button" disabled={busy} onClick={()=>claim(row.key,'X')}>{korean?'X 보상 확인':'Check X reward'}</button>
      </p>}
      {row.x_state && !['OFFERED','HOLDING'].includes(row.x_state) && <p>
        {korean?'X 보상 ':'X reward '}
        {({CONFIRMED:korean?'지급 완료':'Confirmed',EXPIRED:korean?'만료':'Expired',
          READY:korean?'지급 대기':'Queued',SUBMITTED:korean?'송금 확인 중':'Awaiting confirmation',
          REJECTED:korean?'검증 실패':'Rejected'} as Record<string,string>)[row.x_state] ?? (korean?'확인 중':'Pending')}
      </p>}
      {feedback?.key===row.key && <p role="status">{feedback.message}</p>}
    </div>)}
    <button type="button" disabled={busy} onClick={()=>setReload(x=>x+1)}>{korean?'보상 새로고침':'Refresh rewards'}</button>
    {after && <button type="button" disabled={busy} onClick={more}>{korean?'더 보기':'Show more'}</button>}
  </section>;
}
