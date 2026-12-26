import {timingSafeEqual} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {rehearsalNetwork} from '@/lib/rewards/multilevelPreviewConfig';
import {previewV2Network} from '@/lib/rewards/multilevelPreviewDemand';
import {advanceLiveActivity} from '@/lib/rewards/multilevelLiveActivity';
import {runPreviewCycle} from '@/lib/rewards/multilevelCycle';
import {advancePreviewFacts,advancePreviewRound,advancePreviewShares,previewWorkerHealth,recordPreviewAlarms} from '@/lib/rewards/multilevelPreviewWorker';

export async function POST(request:NextRequest) {
  const reply=(status:number,result:unknown)=>NextResponse.json({result},{status,headers:{'Cache-Control':'no-store'}});
  if (!rehearsalNetwork() || !previewV2Network()) {
    return reply(404,'UNAVAILABLE');
  }
  const secret=process.env.CRON_SECRET;
  if (!secret) return reply(503,'WORKER_UNCONFIGURED');
  const supplied=Buffer.from(request.headers.get('authorization') ?? '');
  const expected=Buffer.from('Bearer '+secret);
  if (supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) return reply(401,'UNAUTHORIZED');
  try {
    const task=request.nextUrl.searchParams.get('task');
    if(task==='funding'){
      const {advancePreviewFunding}=await import('@/lib/rewards/multilevelPreviewFunding');
      const watching=process.env.VEINVITE_PREVIEW_POOL_WATCH_ENABLED==='true';
      const [state]=await Promise.all([advancePreviewFunding(),
        // A display refresh must not change the funding result or its alerts.
        watching?advancePreviewFacts().catch(()=>console.error('VeInvite preview facts refresh failed')):null]);
      return reply(['DISABLED','WINDOW_REQUIRED','READ_FAILED','REVIEW'].includes(state.phase)?503:200,state);
    }
    if(task==='windows'||task==='settlement'){
      const {advanceRoundWindows,advanceSettlement}=await import('@/lib/rewards/multilevelSettlementWorker');
      return reply(200,task==='windows'?await advanceRoundWindows():await advanceSettlement());
    }
    if(task==='cycle'){
      const result=await runPreviewCycle({round:advancePreviewRound,live:advanceLiveActivity,facts:advancePreviewFacts,shares:advancePreviewShares,health:previewWorkerHealth});
      try { await recordPreviewAlarms(result.alarms); }
      catch {
        console.error('VeInvite preview alarm ledger unavailable');
        return reply(503,{ok:false,alarms:[...result.alarms,'ALARM_LEDGER_FAILED']});
      }
      return reply(result.ok?200:503,result);
    }
    if(task==='health') return reply(200,await previewWorkerHealth());
    if(task && task!=='shares' && task!=='round') return reply(400,'UNKNOWN_TASK');
    if(task==='shares') {
      const state=await advancePreviewShares();
      return reply(['UNAVAILABLE','BUDGET_LIMIT','DISABLED'].includes(state)?503:200,state);
    }
    const tick=await advancePreviewRound();
    return reply(tick.state==='OPEN'?200:503,tick);
  } catch {
    return reply(503,'WORKER_REVIEW_REQUIRED');
  }
}
