'use client';

import {useEffect,useRef,useState} from 'react';
import styles from './RoundRewards.module.css';
import {GameIcon} from './game/GameUi';
import {ROUND_REWARDS_CHANGED_EVENT} from '@/lib/rewards/roundRewardHistory';
import {fetchWithin} from '@/lib/fetchWithin';
import {rewardNetwork} from '@/lib/rewards/roundRewardNetwork';
import type {SupportedLocale} from '@/lib/i18n/locales';
import {b3trText,fill,roundRewardCopy,roundRewardTime,claimWindowLabel} from '@/lib/i18n/roundRewardCopy';
import {REWARD_OFFSET_COPY} from '@/lib/i18n/rewardOffsetCopy';
import {LEADERBOARD_COPY} from '@/lib/i18n/leaderboardCopy';
import {XBrowserConnect} from './XBrowserConnect';
import {ShareTextCopyButton} from './ShareTextCopyButton';
import {CONNECTIONLESS_SHARE_COPY} from '@/lib/i18n/connectionlessShareCopy';
import {REWARD_X_PROMOTION_AUTO_COPY} from '@/lib/i18n/rewardXPromotionAutoCopy';
import {rewardReceiptShareLabel} from '@/lib/rewards/rewardReceiptShare';
import {categories,shareCopy,shareOpen,type WalletRound} from '@/lib/rewards/multilevelSharePolicy';

const icon={onboarding:'friend',active:'network',leader:'trophy'} as const;
const shareStatus={QUEUED:'shareQueued',PAID:'sharePaid',RETURNED:'shareReturned',REVIEW:'shareReview'} as const;
const returnReason={UNSHARED:'unshared',PRIVATE:'madePrivate',DELETED:'deleted',EDITED:'edited'} as const;

const sumOf=(row:WalletRound,part:'offsetWei'|'xShareHeldWei')=>
  String(row.breakdown.reduce((sum,item)=>sum+BigInt(item[part]??'0'),0n));
const offsetOf=(row:WalletRound)=>sumOf(row,'offsetWei');
const extraOf=(row:WalletRound)=>sumOf(row,'xShareHeldWei');

/** What was taken for invites judged later, or what is still open. */
export function RewardOffset({locale,wei,sign='',note}:{locale:SupportedLocale;wei:string;sign?:string;note?:string}) {
  if(BigInt(wei)<=0n) return null;
  return <div className={styles.part} data-reward-offset>
    <GameIcon name="swap" size={24}/>
    <div className={styles.line}><span>{REWARD_OFFSET_COPY[locale].label}</span><b>{b3trText(locale,wei,sign)}</b></div>
    {note&&<div className={styles.share}>{note}</div>}
  </div>;
}

export function WalletRoundCards({rows,locale,wallet,reload,busy}:{
  rows:WalletRound[];locale:SupportedLocale;wallet:string;reload:()=>Promise<WalletRound[]|null>;busy:boolean;
}) {
  const [loading,setLoading]=useState(false);
  const inFlight=useRef(false);
  const [error,setError]=useState<{round?:number;unavailable?:boolean}|null>(null);
  const visibleError=error&&(error.unavailable||error.round===undefined||rows.some(r=>r.round===error.round&&r.state==='OPEN'));
  const t=roundRewardCopy(locale),x=CONNECTIONLESS_SHARE_COPY[locale];
  const [clicked,setClicked]=useState<Record<string,boolean>>({});
  const [postUrls,setPostUrls]=useState<Record<string,string>>({});
  const [postFeedback,setPostFeedback]=useState<Record<string,'pending'|'invalid'|'closed'|undefined>>({});
  useEffect(()=>{
    const remembered:Record<string,boolean>={};
    try {for(const row of rows) for(const offer of row.offers) if(sessionStorage.getItem('veinvite:shared:'+wallet+':'+offer.token)==='1') remembered[offer.token]=true;} catch {}
    setClicked(previous=>({...previous,...remembered}));
  },[rows,wallet]);
  function rememberShare(token:string){
    setClicked(previous=>({...previous,[token]:true}));
    try {sessionStorage.setItem('veinvite:shared:'+wallet+':'+token,'1');} catch {}
  }
  const [now,setNow]=useState(()=>Date.now());
  const nextDeadline=Math.min(...rows.flatMap(r=>r.offers
    .flatMap(o=>{
      const deadline=Date.parse(o.state==='HOLDING'?o.checkAt??'':o.deadline);
      return o.connectionless?[deadline,deadline+3600000]:[deadline];
    }).filter(t=>t>now)));
  useEffect(()=>{
    if(!Number.isFinite(nextDeadline)) return;
    const timer=setTimeout(()=>setNow(Date.now()),Math.min(86400000,Math.max(0,nextDeadline-Date.now())));
    return ()=>clearTimeout(timer);
  },[nextDeadline,now]);
  const connect=rows.find(r=>r.connectUrl&&r.offers.some(o=>o.state==='OFFERED'&&Date.parse(o.deadline)>now));
  const connectReference=connect?.connectUrl?new URL(connect.connectUrl,'https://veinvite.vercel.app').searchParams.get('inviteCode'):null;
  async function submit(round:number) {
    if(busy||loading||inFlight.current||error?.unavailable) return;
    inFlight.current=true;
    setError(null);setLoading(true);
    try {
      let accepted=false;
      try {
        const response=await fetchWithin(20000,'/api/rewards/multilevel/claims',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({component:'BASE',round,wallet})});
        accepted=response.ok;
      } catch {}
      // The POST may have committed even though its answer was lost. Never send it again here.
      window.dispatchEvent(new Event(ROUND_REWARDS_CHANGED_EVENT));
      const fresh=await reload();
      if(!fresh) setError({round,unavailable:true});
      else if(!accepted&&fresh.some(r=>r.round===round&&r.state==='OPEN')) setError({round});
    } finally {inFlight.current=false;setLoading(false);}
  }
  async function submitPost(token:string){
    const postUrl=postUrls[token]?.trim();
    if(!postUrl||busy||loading||inFlight.current) return;
    inFlight.current=true;
    setLoading(true);setError(null);rememberShare(token);
    setPostFeedback(previous=>({...previous,[token]:'pending'}));
    try {
      const response=await fetchWithin(20000,'/api/rewards/multilevel/claims',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({component:'X',wallet,token,postUrl})});
      const result=await response.json();
      if(result?.result==='INVALID_POST') setPostFeedback(previous=>({...previous,[token]:'invalid'}));
      else if(result?.result==='WINDOW_CLOSED') setPostFeedback(previous=>({...previous,[token]:'closed'}));
      else if(!response.ok&&result?.result!=='RETRY'){
        setPostFeedback(previous=>({...previous,[token]:undefined}));setError({});
      }
      await reload();
    } catch {setError({});await reload();} finally {inFlight.current=false;setLoading(false);}
  }
  return <section aria-label={t.rewards} style={{overflowWrap:'anywhere'}}>
    {rows.map(row=><article key={row.round}>
      <div className={styles.total}>
        <span><span className={styles.totalLabel}>{t.baseTotal}{'\u00a0·'}</span> <span className={styles.when}>{fill(t.round,row.round)}{rewardNetwork==='testnet'&&(locale==='ko'?' · 테스트넷':' · Testnet')}</span></span>
        <h3>{b3trText(locale,row.base)}</h3>
      </div>
      {categories.map(category=>{
        const part=row.breakdown.find(p=>p.category===category);
        if(!part) return null;
        // Before the offset, so that the rows and the offset below add up to the total that arrives.
        const before=String(BigInt(part.baseClaimWei)+BigInt(part.offsetWei??'0'));
        if(before==='0') return null;
        return <div key={category} className={styles.part}>
          <GameIcon name={icon[category]} size={24}/>
          <div className={styles.line}>
            <span>{t[category]}</span><b>{b3trText(locale,before)}</b>
          </div>
        </div>;
      })}
      <RewardOffset locale={locale} wei={offsetOf(row)} sign="−"/>
      {/* One extra for the round. It is not part of the total above, and gives way to the share button. */}
      {row.state!=='CONFIRMED'&&!row.offers.length&&extraOf(row)!=='0'&&<div className={styles.part}>
        <GameIcon name="gift" size={24}/>
        <div className={styles.line}><span>{t.xExtra}</span><b>{b3trText(locale,extraOf(row),'+')}</b></div>
      </div>}
      {row.state==='OPEN'&&!row.closing&&<p className={styles.deadline}><GameIcon name="clock" size={20}/><span>{claimWindowLabel(locale,row)}</span></p>}
      {row.state==='OPEN'&&row.closing?
        <p role="status">{t.roundChanged}</p>:
      row.state==='OPEN'?<button className={styles.primary} data-main-action disabled={busy||loading||!!error?.unavailable}
        onClick={()=>void submit(row.round)}>
        {loading?t.processing:t.claimAll}</button>:
      <div role="status" className={styles.way}>
        {/* Asked, on the way, in the wallet. */}
        <span className={styles.wayDone}><GameIcon name="check" size={22}/></span>
        <span className={row.state==='CONFIRMED'||row.arrived?styles.wayDone:styles.wayNow}><GameIcon name="gift" size={22}/></span>
        <span className={row.state==='CONFIRMED'||row.arrived?styles.wayNow:undefined}><GameIcon name="wallet" size={22}/></span>
        <b>{row.state==='CONFIRMED'?t.paid:row.arrived?t.arrived:t.processing}</b>
      </div>}
      {shareOpen(row)&&<>
        {!row.offers.some(o=>o.connectionless)&&<>
          {row===connect?<p>{t.connectFirst}</p>:
          row.offers.some(o=>o.state==='OFFERED'&&Date.parse(o.deadline)>now)&&<p>{t.shareHow}</p>}
          {row===connect&&<a href={row.connectUrl} className={styles.connect}>{REWARD_X_PROMOTION_AUTO_COPY[locale].connectX}</a>}
          {row===connect&&connectReference&&<XBrowserConnect reference={connectReference} locale={locale} className={styles.other}/>}
        </>}
        {row.shareResults?.map(result=><div key={result.category} className={styles.item}>
          <b>{t.xShare}{'\u00a0· '}<span className={styles.when}>{b3trText(locale,result.amount)}</span></b>
          <p role="status">{t[shareStatus[result.state]]}</p>
          {result.state==='RETURNED'&&result.reason&&<p>{t[returnReason[result.reason]]}</p>}
        </div>)}
        {row.offers.map(offer=>{
          const alternate=offer.connectionless,feedback=postFeedback[offer.token];
          const closed=!!alternate&&(feedback==='closed'||now>=Date.parse(offer.deadline)+3600000);
          const canShare=offer.state==='OFFERED'&&!closed&&Date.parse(offer.deadline)>now;
          const text=offer.link?shareCopy(row,offer.link):'';
          const invalid=feedback==='invalid'||(!loading&&!!alternate?.rejected&&!alternate.submitted);
          const checking=!!(clicked[offer.token]||alternate?.checked||alternate?.submitted||feedback==='pending');
          const canPaste=!!alternate&&!closed&&(invalid||(alternate.mode==='paste'?checking||!canShare:alternate.checked||alternate.submitted||!canShare));
          return <div key={offer.token} className={styles.item}>
            {/* The button below already names the amount. */}
            {!(canShare&&text)&&<b>{t.xShare}{'\u00a0· '}<span className={styles.when}>{b3trText(locale,offer.amount)}</span></b>}
            <p>{offer.state==='HOLDING'?t.keepUntil:t.shareBy}
              {' '}<time className={styles.when} dateTime={offer.checkAt??offer.deadline}>{roundRewardTime(locale,offer.checkAt??offer.deadline)}</time></p>
            {offer.review&&<p role="status">{t.checkDelayed}</p>}
            {offer.state==='HOLDING'&&<p role="status">{t.postFound}</p>}
            {offer.state==='OFFERED'&&!canShare&&!alternate&&<p>{t.windowClosed}</p>}
            {!alternate&&offer.state==='OFFERED'&&text&&checking&&!offer.review&&<p role="status">{x.checking}</p>}
            {alternate&&text?<>
              {closed?<p>{t.windowClosed}</p>:<>
                <p>{x.how}</p>
                {canShare&&<><a href={'https://x.com/intent/post?text='+encodeURIComponent(text)} target="_blank" rel="noopener noreferrer"
                  className={`${styles.shareAction} ${styles.connectionlessShare}`} onClick={()=>rememberShare(offer.token)}>
                  {x.share} <b>{b3trText(locale,offer.amount,'+')}</b></a>
                  <ShareTextCopyButton text={text} locale={locale} deadline={offer.deadline} onCopyStart={()=>rememberShare(offer.token)}/></>}
                <p>{alternate.mode==='paste'?x.paste:x.search}</p>
              </>}
              {invalid&&<p role="alert">{x.invalid}</p>}
              {checking&&!invalid&&(!closed||alternate.submitted)&&<p role="status">{x.checking}</p>}
              {canPaste&&<form className={styles.postForm} onSubmit={event=>{event.preventDefault();void submitPost(offer.token);}}>
                <label htmlFor={'post-'+offer.token}>{x.url}</label>
                <input id={'post-'+offer.token} type="url" inputMode="url" dir="ltr" maxLength={2048} required
                  placeholder="https://x.com/…/status/…" value={postUrls[offer.token]??''}
                  onChange={event=>setPostUrls(previous=>({...previous,[offer.token]:event.target.value}))}/>
                <button disabled={busy||loading||!postUrls[offer.token]?.trim()}>{x.check}</button>
              </form>}
              {row===connect&&<a href={row.connectUrl} className={styles.optionalConnect}>{x.connect}</a>}
              {row===connect&&connectReference&&<XBrowserConnect reference={connectReference} locale={locale} className={styles.other}/>}
              {canShare&&<details><summary>{t.previewPost}</summary><p className={styles.post} dir="ltr">{text}</p></details>}
            </>:offer.state==='OFFERED'&&text?canShare&&<>
              <a href={'https://x.com/intent/post?text='+encodeURIComponent(text)} target="_blank" rel="noopener noreferrer"
                className={styles.shareAction} onClick={()=>rememberShare(offer.token)}>{rewardReceiptShareLabel(locale)} <b>{b3trText(locale,offer.amount,'+')}</b></a>
              <ShareTextCopyButton text={text} locale={locale} deadline={offer.deadline} onCopyStart={()=>rememberShare(offer.token)}/>
              <details><summary>{t.previewPost}</summary>
                <p className={styles.post} dir="ltr">{text}</p></details>
            </>:(connect||offer.state==='HOLDING')?null:<p>{t.needLink}</p>}
          </div>;
        })}
      </>}
    </article>)}
    {visibleError&&<p role="alert">{error?.unavailable?t.unavailable:t.failed}{' '}
      <button disabled={busy||loading} onClick={()=>{setError(null);void reload();}}>{LEADERBOARD_COPY[locale].retry}</button></p>}
  </section>;
}
