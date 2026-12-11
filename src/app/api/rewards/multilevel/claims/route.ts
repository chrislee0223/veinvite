import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { requireWalletSession, WalletAuthenticationError } from '@/lib/walletAuthServer';

function reply(status:number, result:string) {
  return NextResponse.json({result}, {status, headers:{'Cache-Control':'no-store'}});
}

export async function POST(request:NextRequest) {
  const network=process.env.VECHAIN_NETWORK;
  if (process.env.VERCEL_ENV!=='preview' ||
      process.env.VEINVITE_MULTILEVEL_PREVIEW_SETTLEMENT_REHEARSAL_ENABLED!=='true' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL!=='https://bpppslplhmppxzvdkwxs.supabase.co' ||
      (network!=='testnet' && network!=='testnet-staging')) return reply(404,'UNAVAILABLE');

  if (request.headers.get('origin')!==request.nextUrl.origin) return reply(403,'INVALID_ORIGIN');
  try {
    const session=await requireWalletSession({request});
    const wallet=session.walletAddress.toLowerCase();
    const limited=await enforceRateLimits([
      {scope:'multilevel_preview_base_claim',subject:wallet,limit:10,windowSeconds:60},
    ]);
    if (limited) return limited;
    const body=await request.json().catch(()=>null);
    const key=body?.entitlementKey;
    if (typeof key!=='string' || key.length<1 || key.length>420) return reply(400,'INVALID_ENTITLEMENT');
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
