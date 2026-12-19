import {timingSafeEqual} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {previewV2Network} from '@/lib/rewards/multilevelPreviewDemand';
import {advancePreviewRound,advancePreviewShares} from '@/lib/rewards/multilevelPreviewWorker';

export async function POST(request:NextRequest) {
  const reply=(status:number,result:unknown)=>NextResponse.json({result},{status,headers:{'Cache-Control':'no-store'}});
  if (!previewV2Network()) {
    return reply(404,'UNAVAILABLE');
  }
  const secret=process.env.CRON_SECRET;
  if (!secret) return reply(503,'WORKER_UNCONFIGURED');
  const supplied=Buffer.from(request.headers.get('authorization') ?? '');
  const expected=Buffer.from('Bearer '+secret);
  if (supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) return reply(401,'UNAUTHORIZED');
  try {
    if(request.nextUrl.searchParams.get('task')==='shares') {
      const state=await advancePreviewShares();
      return reply(['UNAVAILABLE','BUDGET_LIMIT','DISABLED'].includes(state)?503:200,state);
    }
    const tick=await advancePreviewRound();
    return reply(tick.state==='OPEN'?200:503,tick);
  } catch {
    return reply(503,'WORKER_REVIEW_REQUIRED');
  }
}
