import {timingSafeEqual} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {previewClaimNetwork} from '@/lib/rewards/multilevelPreviewConfig';
import {advanceTestnetTransfers} from '@/lib/rewards/multilevelPreviewTransfer';

export async function POST(request:NextRequest) {
  const reply=(status:number,result:string)=>NextResponse.json({result},{status,headers:{'Cache-Control':'no-store'}});
  if (!previewClaimNetwork() || process.env.VEINVITE_MULTILEVEL_TESTNET_TRANSFERS_ENABLED!=='true') {
    return reply(404,'UNAVAILABLE');
  }
  const secret=process.env.CRON_SECRET;
  if (!secret) return reply(503,'WORKER_UNCONFIGURED');
  const supplied=Buffer.from(request.headers.get('authorization') ?? '');
  const expected=Buffer.from('Bearer '+secret);
  if (supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) return reply(401,'UNAUTHORIZED');
  try {
    const result=await advanceTestnetTransfers();
    const blocked=['SIGNER_UNAVAILABLE','SIGNER_MISMATCH','POOL_UNAVAILABLE','DISABLED','TRANSFER_REVIEW_REQUIRED'].includes(result);
    return reply(blocked?503:200,result);
  } catch {
    return reply(503,'TRANSFER_REVIEW_REQUIRED');
  }
}
