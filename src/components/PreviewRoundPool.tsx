'use client';
import {usePreviewPanel,poolMessage,type PoolState} from './usePreviewPanel';
import styles from './RoundPanels.module.css';
import {categories,rewardNames,displayB3tr} from '@/lib/rewards/multilevelSharePolicy';

type Pool={round:number;state:PoolState;pool:string|null;successes:number;closes:string};
export function PreviewRoundPool({korean,fixture,onTab}:{korean:boolean;fixture?:Pool;onTab?:(tab:"guide"|"leaderboard")=>void}) {
  const response=usePreviewPanel<Pool>('panel=pool',fixture);
  const current=response?.data;
  const pool=current?.state==='READY'&&current.pool!==null?{...current,pool:current.pool}:null;
  const state=response?.retry&&current?.state!=='DELAYED'?'RETRY':current?.state;
  const details=korean?
    ['친구가 초대받아 첫 미션을 완료하면 보상을 받아요.','초대로 연결된 친구와 내가 VeBetter에서 활동하고 투표하면 보상을 받아요.','이번 라운드에 직접 초대 성공이 가장 많으면 보상을 받아요.']:
    ['Earn when an invited friend finishes the first mission.','Earn when you and friends connected by invites use VeBetter and vote.','Earn for the most successful direct invites this round.'];
  return <section aria-label={korean?'이번 라운드 보상 풀':'Round reward pool'} className={styles.pool}>
    <span className={styles.eyebrow}>{korean?'이번 라운드 보상 풀':'Round reward pool'}{current?(korean?' · '+current.round+'라운드':' · Round '+current.round):''}</span>
    <div role="status" aria-live="polite" className={styles.amount}>
      {pool?displayB3tr(pool.pool)+' B3TR':poolMessage(state,korean)}</div>
    {pool&&response?.retry&&<p>{poolMessage('RETRY',korean)}</p>}
    {categories.map((key,i)=>{
      const percent=[60,30,10][i];
      return <details name="reward-category" key={key}>
        <summary>
          <span>{rewardNames[key][korean?1:0]} <small>{percent}%</small></span>
          <strong>{pool?displayB3tr(String(BigInt(pool.pool)*BigInt(percent)/100n))+' B3TR':'…'}</strong>
        </summary>
        <p>{details[i]}</p>
        {pool&&i===0&&pool.successes>0&&<div className={styles.estimate}><span>{korean?'직접 초대 성공 1명당 예상 보상':'Estimated per successful direct invite'}</span>
          <b>{displayB3tr(String(BigInt(pool.pool)*60n/100n/BigInt(pool.successes)*70n/100n))} B3TR</b></div>}
        {i>0&&onTab&&<button type="button" onClick={()=>onTab(i===1?'guide':'leaderboard')}>{i===1?(korean?'내 네트워크 확인하기':'My network'):(korean?'이번 라운드 순위 확인하기':'Round rankings')}</button>}
      </details>;
    })}
  </section>;
}
