'use client';

import {useEffect,useState} from 'react';
import {categories,displayB3tr,labels,shareCopy,type WalletRound} from '@/lib/rewards/multilevelSharePolicy';

export function WalletRoundCards({rows,korean,wallet,reload,busy}:{
  rows:WalletRound[];korean:boolean;wallet:string;reload:()=>void;busy:boolean;
}) {
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(false);
  const lang=korean?1:0;
  const [now,setNow]=useState(()=>Date.now());
  const nextDeadline=Math.min(...rows.flatMap(r=>r.offers.filter(o=>o.state==='OFFERED')
    .map(o=>Date.parse(o.deadline)).filter(t=>t>now)));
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
        return <p key={category} style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
          <span>{labels[category][lang]}</span><b>{displayB3tr(part.baseClaimWei)} B3TR</b></p>;
      })}
      {row.state==='OPEN'?<button className="primaryAction" disabled={busy||loading}
        onClick={()=>void submit({component:'BASE',round:row.round})}>
        {korean?'한 번에 수령':'Claim all'}</button>:
      <p role="status">{row.state==='RESERVED'?(korean?'수령 신청 접수':'Claim requested'):(korean?'수령 완료':'Claim confirmed')}</p>}
      {row.state==='CONFIRMED'&&row.offers.length>0&&<>
        <p>{korean?'수령 후 24시간 이내에 항목별로 X에 공유하고 24시간 공개로 유지하세요.':
          'Share each reward on X within 24 hours of receipt and keep it public for 24 hours.'}</p>
        {row===connect&&<a href={row.connectUrl} style={action}>{korean?'X 계정 연결':'Connect X account'}</a>}
        {categories.map(category=>{
          const offer=row.offers.find(o=>o.category===category);
          const part=row.breakdown.find(p=>p.category===category);
          if(!offer||!part) return null;
          const text=offer.link?shareCopy({category,round:row.round,base:part.baseClaimWei,link:offer.link}):'';
          return <div key={offer.token} style={{borderTop:'1px solid #94a3b855',paddingBlock:12}}>
            <b>{labels[category][lang]} · {displayB3tr(offer.amount)} B3TR</b>
            <p>{offer.state==='HOLDING'?(korean?'확인 예정':'Check after'):(korean?'공유 마감':'Share by')}
              {' '}{new Date(offer.checkAt??offer.deadline).toLocaleString(korean?'ko-KR':'en-US')}</p>
            {text?<form onSubmit={e=>{e.preventDefault();void submit({component:'X',token:offer.token,
              postUrl:new FormData(e.currentTarget).get('postUrl')});}}>
              {offer.state==='OFFERED'&&Date.parse(offer.deadline)>now&&
                <a href={'https://x.com/intent/post?text='+encodeURIComponent(text)} target="_blank" rel="noopener noreferrer"
                  style={action}>{korean?'X에 공유하기':'Share on X'}</a>}
              {offer.state==='OFFERED'&&<details><summary>{korean?'X 공유 문구 미리보기':'Preview X post'}</summary>
                <p style={{whiteSpace:'pre-wrap'}}>{text}</p></details>}
              <label>{korean?'X 게시물 주소':'X post URL'}<input required type="url" name="postUrl"
                style={{width:'100%',boxSizing:'border-box',display:'block'}}/></label>
              <button disabled={busy||loading}>{korean?'게시물 확인':'Verify post'}</button>
            </form>:connect?null:<p>{korean?'연결된 X 계정과 초대 링크가 필요해요.':'A linked X account and referral link are required.'}</p>}
          </div>;
        })}
      </>}
    </article>)}
    {error&&<p role="alert">{korean?'처리하지 못했어요. 다시 확인해 주세요.':'Unable to process. Please check again.'}</p>}
    {rows.length>0&&<button disabled={busy||loading} onClick={reload}>{korean?'보상 새로고침':'Refresh rewards'}</button>}
  </section>;
}
