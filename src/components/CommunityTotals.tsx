'use client';

import {useEffect,useRef,useState} from 'react';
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

function Total({label,value}:{label:string;value:number|undefined}){
  const shown=useCountUp(value);
  const text=(value??0).toLocaleString('en-US');
  // The final number holds the width, so that nothing beside it moves while it counts.
  return <span className={styles.total}><span>{label}</span>
    <b><span className={styles.final}>{text}</span><span className={styles.running} aria-hidden="true">{shown.toLocaleString('en-US')}</span></b></span>;
}

export function CommunityTotals({totals,joined,active}:{totals:Totals|undefined;joined:string;active:string}){
  return <p className={styles.line} data-wait={!totals||undefined}>
    <Total label={joined} value={totals?.joined}/><i aria-hidden="true">·</i><Total label={active} value={totals?.active}/></p>;
}
