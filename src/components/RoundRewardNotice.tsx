'use client';

import type {Locale} from '@/lib/i18n/locales';
import {b3trText,fill,roundRewardCopy,claimWindowLabel} from '@/lib/i18n/roundRewardCopy';
import type {RoundNotice} from '@/lib/rewards/roundRewardHistory';

export function RoundRewardNotice({notice,locale,onGo}:{notice:RoundNotice;locale:Locale;onGo:()=>void}) {
  const t=roundRewardCopy(locale);
  return <section aria-label={fill(t.noticeTitle,notice.round)} style={{flex:'0 1 auto',minHeight:0,overflowY:'auto',
    padding:'14px 16px',borderBottom:'1px solid var(--gx-line)',background:'transparent',
    fontSize:'.72rem',lineHeight:1.55,overflowWrap:'anywhere'}}>
    <strong style={{fontSize:'.82rem'}}>{fill(t.noticeTitle,notice.round)}</strong>
    <ul style={{listStyle:'none',margin:'8px 0 0',padding:0}}>
      {notice.breakdown.map(part=><li key={part.category} style={{display:'flex',justifyContent:'space-between',gap:8}}>
        <span>{t[part.category]}</span><span style={{whiteSpace:'nowrap'}}>{b3trText(locale,part.baseClaimWei)}</span></li>)}
      <li style={{display:'flex',justifyContent:'space-between',gap:8,fontWeight:800,color:'var(--gx-gold-text)'}}>
        <span>{t.totalNow}</span><span style={{whiteSpace:'nowrap'}}>{b3trText(locale,notice.base)}</span></li>
    </ul>
    <p style={{margin:'8px 0 10px',color:'var(--gx-sub)'}}>{claimWindowLabel(locale,notice)}</p>
    <button type="button" onClick={onGo} style={{width:'100%',minHeight:44,border:0,borderRadius:12,background:'var(--gx-gold)',
      color:'var(--gx-on-gold)',font:'inherit',fontWeight:900,cursor:'pointer'}}>{t.goClaim}</button>
  </section>;
}
