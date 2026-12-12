import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { previewClaimNetwork } from '@/lib/rewards/multilevelPreviewConfig';
import { checkPreviewXPost, linkedReferralKey } from '@/lib/rewards/multilevelPreviewX';
import { xOAuthConfig } from '@/lib/rewards/rewardXPromotionOAuth';
import { requireWalletSession, WalletAuthenticationError } from '@/lib/walletAuthServer';

function reply(status:number, result:string) {
  return NextResponse.json({result}, {status, headers:{'Cache-Control':'no-store'}});
}

export async function GET(request:NextRequest) {
  const network=previewClaimNetwork();
  if (!network) return reply(404,'UNAVAILABLE');
  try {
    const session=await requireWalletSession({request,expectedWallet:request.nextUrl.searchParams.get('wallet') ?? undefined});
    const after=request.nextUrl.searchParams.get('after');
    if (after && after.length>400) return reply(400,'INVALID_CURSOR');
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_list_base_claims_v1',{
      p_network:network,p_wallet:session.walletAddress.toLowerCase(),p_after:after,
    });
    if (error || !Array.isArray(data)) return reply(503,'CLAIM_UNAVAILABLE');
    const page=data.slice(0,25);
    const identity=page.some(row=>row.x_state==='OFFERED')
      ? await linkedReferralKey(session.walletAddress.toLowerCase(),network) : null;
    const canConnect=identity && !identity.author && xOAuthConfig(request.nextUrl.origin);
    const rows=page.map(({share_token,...row})=>({
      ...row,shareUrl:identity?.author && share_token && row.x_state==='OFFERED'
        ? 'https://veinvite.vercel.app/s/'+encodeURIComponent(identity.key)+'?xp='+share_token : null,
      connectUrl:canConnect && share_token && row.x_state==='OFFERED'
        ? '/api/rewards/x-promotion/x-connect/start?inviteCode='+encodeURIComponent('ml:'+share_token) : null,
    }));
    return NextResponse.json({rows,after:data.length>25 ? rows[24].key : null},
      {headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    if (error instanceof WalletAuthenticationError) return reply(error.status,'WALLET_SESSION_REQUIRED');
    return reply(503,'CLAIM_UNAVAILABLE');
  }
}

export async function POST(request:NextRequest) {
  const network=previewClaimNetwork();
  if (!network) return reply(404,'UNAVAILABLE');

  if (request.headers.get('origin')!==request.nextUrl.origin) return reply(403,'INVALID_ORIGIN');
  try {
    const body=await request.json().catch(()=>null);
    if (typeof body?.wallet!=='string' || !/^0x[0-9a-f]{40}$/i.test(body.wallet))
      return reply(400,'INVALID_WALLET');
    const session=await requireWalletSession({request,expectedWallet:body.wallet});
    const wallet=session.walletAddress.toLowerCase();
    const limited=await enforceRateLimits([
      {scope:'multilevel_preview_base_claim',subject:wallet,limit:10,windowSeconds:60},
    ]);
    if (limited) return limited;
    const key=body?.entitlementKey;
    if (typeof key!=='string' || key.length<5 || key.length>400) return reply(400,'INVALID_ENTITLEMENT');
    if (body.component==='X') {
      const result=await checkPreviewXPost(wallet,key,body.postUrl);
      if (['HOLDING','RESERVED','ALREADY_RECORDED'].includes(result)) return reply(200,result);
      return reply(result==='RETRY'?503:422,result);
    }
    if (body.component!=='BASE') return reply(400,'INVALID_COMPONENT');
    const {data,error}=await supabaseAdmin.rpc('multilevel_preview_reserve_base_claim_v1',{
      p_network:network,p_wallet:wallet,p_entitlement_key:key,
    });
    if (error) return reply(503,'CLAIM_UNAVAILABLE');
    if (data==='UNAVAILABLE') return reply(404,'UNAVAILABLE');
    if (data==='RESERVED' || data==='ALREADY_RECORDED') return reply(200,data);
    return reply(503,'CLAIM_UNAVAILABLE');
  } catch (error) {
    if (error instanceof WalletAuthenticationError) return reply(error.status,'WALLET_SESSION_REQUIRED');
    return reply(503,'CLAIM_UNAVAILABLE');
  }
}
