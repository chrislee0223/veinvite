'use client';

import {useEffect,useState} from 'react';
import {ROUND_REWARDS_CHANGED_EVENT} from '@/lib/rewards/roundRewardHistory';
import {categories,displayB3tr,labels,shareCopy,type WalletRound} from '@/lib/rewards/multilevelSharePolicy';

const shareStatus={
  QUEUED:['X reward pending payment','X 보상 지급 대기'],
  PAID:['X reward paid','X 보상 지급 완료'],
  RETURNED:['Returned to the reward pool','보상 풀로 반환 완료'],
  REVIEW:['X reward under review','X 보상 확인 중'],
} as const;

const returnReason={
  UNSHARED:['No qualifying share during the posting window','기한 내 공유 없음'],
  PRIVATE:['Account set to private during the 24-hour period','24시간 이내 계정 비공개 전환'],
  DELETED:['Post deleted during the 24-hour period','24시간 이내 게시물 삭제'],
  EDITED:['Required details removed during the 24-hour period','24시간 이내 필수 내용 변경'],
} as const;

export function WalletRoundCards({rows,korean,wallet,reload,busy}:{
  rows:WalletRound[];korean:boolean;wallet:string;reload:()=>void;busy:boolean;
}) {
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(false);
  const lang=korean?1:0;
  const [now,setNow]=useState(()=>Date.now());
  const nextDeadline=Math.min(...rows.flatMap(r=>r.offers
    .map(o=>Date.parse(o.state==='HOLDING'?o.checkAt??'':o.deadline)).filter(t=>t>now)));
  useEffect(()=>{
    if(!Number.isFinite(nextDeadline)) return;
    const timer=setTimeout(()=>setNow(Date.now()),Math.min(86400000,Math.max(0,nextDeadline-Date.now())));
    return ()=>clearTimeout(timer);
  },[nextDeadline,now]);
  const connect=rows.find(r=>r.connectUrl&&r.offers.some(o=>o.state==='OFFERED'&&Date.parse(o.deadline)>now));
  const action={display:'inline-flex',minHeight:44,alignItems:'center',fontWeight:700,color:'inherit'} as const;
  async function submit(body:Record<string,unknown>) {
    if(busy||loading) return;
    setError(false);setLoading(true);
    try {
      const response=await fetch('/api/rewards/multilevel/claims',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,wallet})});
      if(body.component==='BASE') window.dispatchEvent(new Event(ROUND_REWARDS_CHANGED_EVENT));
      // The round may have ended while this screen was open. Show the ledger, not a stale button.
      if(response.status===404&&body.component==='BASE') {reload();return;}
      if(!response.ok) throw new Error('UNAVAILABLE');
      reload();
    } catch {setError(true);} finally {setLoading(false);}
  }
  return <section aria-label={korean?'라운드 보상':'Round rewards'} style={{overflowWrap:'anywhere'}}>
    {rows.map(row=><article key={row.round} style={{padding:'16px',border:'1px solid #94a3b855',borderRadius:16,marginBlock:12}}>
      <strong>{korean?row.round+'라운드':'Round '+row.round} · {korean?'테스트넷':'Testnet'}</strong>
      <h3>{korean?'기본 보상 합계':'Total base rewards'} {displayB3tr(row.base)} B3TR</h3>
      {categories.map(category=>{
        const part=row.breakdown.find(p=>p.category===category);
        if(!part||part.baseClaimWei==='0') return null;
        return <div key={category} style={{marginBlock:12}}>
          <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
            <span>{labels[category][lang]}</span><b>{displayB3tr(part.baseClaimWei)} B3TR</b>
          </div>
          {row.state!=='CONFIRMED'&&part.xShareHeldWei&&part.xShareHeldWei!=='0'&&
            <div style={{marginTop:4,fontSize:'0.9em'}}>
              {korean?'X 공유 조건 충족 시 별도 지급':'Separate reward for qualifying X post'} · {displayB3tr(part.xShareHeldWei)} B3TR
            </div>}
        </div>;
      })}
      {row.state==='OPEN'&&!row.closing&&<p>{korean?
        '이번 라운드가 끝나기 전에 보상을 수령해 주세요. 미수령 보상은 다음 라운드 전체 참여자 보상 풀로 반환됩니다.':
        'Claim before this round ends. Unclaimed rewards return to the shared pool for the next round.'}</p>}
      {row.state==='OPEN'&&row.closing?
        <p role="status">{korean?'라운드가 바뀌어 수령 상태를 확인하고 있어요.':'The round has changed. Checking your claim status.'}</p>:
      row.state==='OPEN'?<button className="primaryAction" disabled={busy||loading}
        onClick={()=>void submit({component:'BASE',round:row.round})}>
        {korean?'한 번에 수령':'Claim all'}</button>:
      <p role="status">{row.state==='RESERVED'?(korean?'지급 처리 중':'Payment processing'):(korean?'지급 완료':'Payment complete')}</p>}
      {row.state==='CONFIRMED'&&<>
        {row.offers.some(o=>o.state==='OFFERED'&&Date.parse(o.deadline)>now)&&<p>{korean?'수령 후 24시간 이내에 항목별로 X에 공유하고 24시간 공개로 유지하세요.':
          'Share each reward on X within 24 hours of receipt and keep it public for 24 hours.'}</p>}
        {row===connect&&<a href={row.connectUrl} style={action}>{korean?'X 계정 연결':'Connect X account'}</a>}
        {categories.map(category=>{
          const result=row.shareResults?.find(o=>o.category===category);
          if(result) return <div key={category} style={{borderTop:'1px solid #94a3b855',paddingBlock:12}}>
            <b>{labels[category][lang]} · {displayB3tr(result.amount)} B3TR</b>
            <p role="status">{shareStatus[result.state][lang]}</p>
            {result.state==='RETURNED'&&result.reason&&<p>{returnReason[result.reason]?.[lang]}</p>}
          </div>;
          const offer=row.offers.find(o=>o.category===category);
          const part=row.breakdown.find(p=>p.category===category);
          if(!offer||!part) return null;
          const canShare=offer.state==='OFFERED'&&Date.parse(offer.deadline)>now;
          const due=offer.state==='HOLDING'&&Date.parse(offer.checkAt??'')<=now;
          const text=offer.link?shareCopy({category,round:row.round,base:part.baseClaimWei,link:offer.link}):'';
          return <div key={offer.token} style={{borderTop:'1px solid #94a3b855',paddingBlock:12}}>
            <b>{labels[category][lang]} · {displayB3tr(offer.amount)} B3TR</b>
            <p>{offer.state==='HOLDING'?(korean?'확인 예정':'Check after'):(korean?'공유 마감':'Share by')}
              {' '}{new Date(offer.checkAt??offer.deadline).toLocaleString(korean?'ko-KR':'en-US')}</p>
            {offer.review&&<p role="status">{korean?'X 확인이 늦어지고 있어요. 이 항목은 지급이나 반환 없이 다시 확인합니다.':
              'X verification is delayed. We will check again before paying or returning this reward.'}</p>}
            {offer.state==='HOLDING'&&<>
              <p role="status">{korean?'게시물 등록 완료 · 24시간 공개 유지 확인 중':
                'Post registered · Checking the 24-hour public period'}</p>
              {due&&<button disabled={busy||loading} onClick={()=>void submit({component:'X',token:offer.token})}>
                {korean?'X 보상 확인':'Check X reward'}</button>}
            </>}
            {offer.state==='OFFERED'&&!canShare&&<p>{korean?'공유 기한이 지났습니다. 기한 안에 올린 게시물은 확인할 수 있습니다.':
              'The sharing window has closed. Posts published on time can still be verified.'}</p>}
            {offer.state==='OFFERED'&&text?<form onSubmit={e=>{e.preventDefault();void submit({component:'X',token:offer.token,
              postUrl:new FormData(e.currentTarget).get('postUrl')});}}>
              {canShare&&
                <a href={'https://x.com/intent/post?text='+encodeURIComponent(text)} target="_blank" rel="noopener noreferrer"
                  style={action}>{korean?'X에 공유하기':'Share on X'}</a>}
              {canShare&&<details><summary>{korean?'X 공유 문구 미리보기':'Preview X post'}</summary>
                <p style={{whiteSpace:'pre-wrap'}}>{text}</p></details>}
              <label>{korean?'X 게시물 주소':'X post URL'}<input required type="url" name="postUrl"
                style={{width:'100%',boxSizing:'border-box',display:'block'}}/></label>
              <button disabled={busy||loading}>{korean?'게시물 확인':'Verify post'}</button>
            </form>:(connect||offer.state==='HOLDING')?null:<p>{korean?'연결된 X 계정과 초대 링크가 필요해요.':'A linked X account and referral link are required.'}</p>}
          </div>;
        })}
      </>}
    </article>)}
    {error&&<p role="alert">{korean?'처리하지 못했어요. 다시 확인해 주세요.':'Unable to process. Please check again.'}</p>}
    {rows.length>0&&<button disabled={busy||loading} onClick={reload}>{korean?'보상 새로고침':'Refresh rewards'}</button>}
  </section>;
}
