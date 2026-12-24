'use client';

import {displayB3tr,rewardNames} from '@/lib/rewards/multilevelSharePolicy';
import type {RoundNotice} from '@/lib/rewards/roundRewardHistory';

export function RoundRewardNotice({notice,korean,onGo}:{notice:RoundNotice;korean:boolean;onGo:()=>void}) {
  const lang=korean?1:0;
  return <section aria-label={korean?'받을 보상':'Rewards to claim'} style={{flex:'0 1 auto',minHeight:0,overflowY:'auto',
    padding:'14px 16px',borderBottom:'1px solid rgba(244,183,40,.2)',background:'rgba(244,183,40,.07)',
    fontSize:'.72rem',lineHeight:1.55,overflowWrap:'anywhere'}}>
    <strong style={{fontSize:'.82rem'}}>{korean?notice.round+'라운드 보상을 받을 수 있어요':'Round '+notice.round+' rewards are ready'}</strong>
    <ul style={{listStyle:'none',margin:'8px 0 0',padding:0}}>
      {notice.breakdown.map(part=><li key={part.category} style={{display:'flex',justifyContent:'space-between',gap:8}}>
        <span>{rewardNames[part.category][lang]}</span><span dir="ltr">{displayB3tr(part.baseClaimWei)} B3TR</span></li>)}
      <li style={{display:'flex',justifyContent:'space-between',gap:8,fontWeight:800,color:'#ffd04a'}}>
        <span>{korean?'지금 받을 합계':'Total to claim now'}</span><span dir="ltr">{displayB3tr(notice.base)} B3TR</span></li>
    </ul>
    <p style={{margin:'8px 0 10px',color:'#aaa39a'}}>{korean?
      '이번 라운드가 끝나기 전에 보상을 수령해 주세요. 미수령 보상은 다음 라운드 전체 참여자 보상 풀로 반환됩니다.':
      'Claim before this round ends. Unclaimed rewards return to the shared pool for the next round.'}</p>
    <button type="button" onClick={onGo} style={{width:'100%',minHeight:44,border:0,borderRadius:12,background:'#f4b728',
      color:'#17120a',font:'inherit',fontWeight:900,cursor:'pointer'}}>{korean?'보상 받으러 가기':'Go to claim'}</button>
  </section>;
}
