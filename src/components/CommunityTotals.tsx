'use client';

import {useEffect,useRef,useState} from 'react';
import type {SupportedLocale} from '@/lib/i18n/locales';
import {LEADERBOARD_TOTALS_COPY} from '@/lib/i18n/leaderboardTotalsCopy';
import type {CommunityTotals as Totals} from '@/lib/rewards/communityTotals';
import styles from './CommunityTotals.module.css';

const COUNT_MS=800;

/** Counts up to the value when the screen opens, and from the old value when a newer one arrives. */
function useCountUp(value:number|undefined){
  const [shown,setShown]=useState(0);
  const from=useRef(0);
  useEffect(()=>{
    if(value===undefined) return;
    const start=from.current;
    if(start===value||matchMedia('(prefers-reduced-motion:reduce)').matches){from.current=value;setShown(value);return}
    const began=performance.now();
    let frame=requestAnimationFrame(function step(now){
      const part=Math.min(1,Math.max(0,now-began)/COUNT_MS);
      from.current=Math.round(start+(value-start)*(1-(1-part)**3));
      setShown(from.current);
      if(part<1) frame=requestAnimationFrame(step);
    });
    return ()=>cancelAnimationFrame(frame);
  },[value]);
  return shown;
}

export function CommunityTotals({totals,locale}:{totals:Totals|undefined;locale:SupportedLocale}){
  const shown=useCountUp(totals?.joined);
  const copy=LEADERBOARD_TOTALS_COPY[locale];
  // The final number holds the width, so that nothing moves while it counts.
  return <div className={styles.totals} data-wait={!totals||undefined}>
    <p className={styles.started}><b><span className={styles.final}>{(totals?.joined??0).toLocaleString('en-US')}</span>
      <span className={styles.running} aria-hidden="true">{shown.toLocaleString('en-US')}</span></b> <span>{copy.started}</span></p>
    <p className={styles.active}><i aria-hidden="true"/>{copy.active.replace('{n}',(totals?.active??0).toLocaleString('en-US'))}</p>
  </div>;
}
