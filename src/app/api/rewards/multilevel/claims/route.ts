import {previewV2Network,trackPreviewVisit} from '@/lib/rewards/multilevelPreviewDemand';
import {walletRounds,observeWalletPost,openOffset} from '@/lib/rewards/multilevelWalletApi';
import {readCountryRanks} from '@/lib/rewards/countryRanks';
import {ranksCacheHeaders} from '@/lib/rewards/ranksCacheHeaders';
import {communityTotals} from '@/lib/rewards/communityTotals';
import {historyCursor} from '@/lib/rewards/roundRewardHistory';
import { after, NextRequest, NextResponse } from 'next/server';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { groupedClaims, previewClaimNetwork } from '@/lib/rewards/multilevelPreviewConfig';
import { checkPreviewXPost, linkedReferralKey } from '@/lib/rewards/multilevelPreviewX';
import { xOAuthConfig } from '@/lib/rewards/rewardXPromotionOAuth';
import { sendClaimNow } from '@/lib/rewards/multilevelPreviewTransfer';
import { shownPoolState } from '@/lib/rewards/multilevelPoolWait';
import { requireWalletSession, WalletAuthenticationError } from '@/lib/walletAuthServer';

function reply(status:number, result:string) {
  return NextResponse.json({result}, {status, headers:{'Cache-Control':'no-store'}});
}

export async function GET(request:NextRequest) {
  const network=previewClaimNetwork();
  if (!network) return reply(404,'UNAVAILABLE');
  try {
    if(previewV2Network() && request.nextUrl.searchParams.get('panel')==='pool') {
      const {data,error}=await supabaseAdmin.rpc('multilevel_preview_pool_v2',{p_network:network});
      if(error||!data) return reply(503,'UNAVAILABLE');
      return NextResponse.json({...data,state:shownPoolState(data.state,data.closes,Date.now())},{headers:{'Cache-Control':'no-store'}});
    }
    const query=request.nextUrl.searchParams;
    if(previewV2Network() && query.get('panel')==='ranks') {
      const page=Number(query.get('page')??0);
      if(!Number.isSafeInteger(page)||page<0||page>100000) return reply(400,'INVALID_PAGE');
      const country=query.get('country')==='1',sort=query.get('sort')??'total';
      const read=(at:number)=>supabaseAdmin.rpc('multilevel_preview_ranks_v2',{
        p_network:network,p_country:country,p_all:query.get('all')==='1',p_sort:sort,p_page:at,
      });
      const [ranks,all]=await Promise.all([
        country?readCountryRanks(read,sort,page):read(page).then(({data,error})=>error||!data?.round?null:data),
        supabaseAdmin.rpc('multilevel_preview_totals_v2',{p_network:network}),
      ]);
      if(!ranks) return reply(503,'UNAVAILABLE');
      // The table never fails because of the totals above it. Without them they are left out.
      const totals=all.error?undefined:communityTotals(all.data);
      return NextResponse.json({...ranks,totals},{headers:ranksCacheHeaders(query,ranks,totals,Date.now(),request.nextUrl.search.slice(1))});
    }
    const session=await requireWalletSession({request,expectedWallet:request.nextUrl.searchParams.get('wallet') ?? undefined});
    if(previewV2Network() && query.get('panel')==='stats') {
      const root=query.get('root')?.toLowerCase();
      if(!root||!/^0x[0-9a-f]{40}$/.test(root)) return reply(400,'INVALID_ROOT');
      const self=root===session.walletAddress.toLowerCase();
      const [{data,error},pool]=await Promise.all([
        supabaseAdmin.rpc('multilevel_preview_stats_v2',{p_network:network,p_root:root,p_self:self}),
        self?supabaseAdmin.rpc('multilevel_preview_pool_v2',{p_network:network}):null,
      ]);
      if(error||!data) return reply(503,'UNAVAILABLE');
      const sharedBefore=pool?.data?.sharedBefore===true&&pool.data.round===data.round;
      return NextResponse.json({...data,sharedBefore,
        poolState:shownPoolState(data.poolState,data.closes,Date.now())},{headers:{'Cache-Control':'private, no-store'}});
    }
    if(previewV2Network() && query.get('panel')==='notice') {
      const {data,error}=await supabaseAdmin.rpc('multilevel_preview_notice_v2',{
        p_network:network,p_wallet:session.walletAddress.toLowerCase(),
      });
      if(error) return reply(503,'UNAVAILABLE');
      return NextResponse.json({notice:data??null},{headers:{'Cache-Control':'private, no-store'}});
    }
    if(previewV2Network() && query.get('panel')==='history') {
      const before=historyCursor(query.get('before'));
      if(before===undefined) return reply(400,'INVALID_CURSOR');
      const {data,error}=await supabaseAdmin.rpc('multilevel_preview_history_v2',{
        p_network:network,p_wallet:session.walletAddress.toLowerCase(),p_before:before,
      });
      if(error||!Array.isArray(data?.rows)) return reply(503,'UNAVAILABLE');
      return NextResponse.json(data,{headers:{'Cache-Control':'private, no-store'}});
    }
    if(groupedClaims()) {
      const address=session.walletAddress.toLowerCase();
      const [rounds,waiting,owedWei]=await Promise.all([
        walletRounds(network,address,Boolean(xOAuthConfig(request.nextUrl.origin))),
        query.get('panel')==='payments'?null:trackPreviewVisit(address,'VISIT'),
        network==='mainnet'?openOffset(address):'0',
      ]);
      return NextResponse.json({rows:[],after:null,rounds,waiting,owedWei},
        {headers:{'Cache-Control':'private, no-store'}});
    }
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
    // Opening the notice list is not a claim attempt and does not use up the claim limit.
    if(previewV2Network() && body.component==='SEEN') {
      if(!Number.isSafeInteger(body.round)||body.round<1) return reply(400,'INVALID_ROUND');
      const busy=await enforceRateLimits([
        {scope:'multilevel_preview_notice_seen',subject:wallet,limit:30,windowSeconds:60},
      ]);
      if(busy) return busy;
      const {error}=await supabaseAdmin.rpc('multilevel_preview_notice_seen_v2',{
        p_network:network,p_wallet:wallet,p_round:body.round,
      });
      return error?reply(503,'UNAVAILABLE'):reply(200,'SEEN');
    }
    const limited=await enforceRateLimits([
      {scope:'multilevel_preview_base_claim',subject:wallet,limit:10,windowSeconds:60},
    ]);
    if (limited) return limited;
    if(groupedClaims()) {
      if(body.component==='X') {
        const result=await observeWalletPost(network,wallet,body.token,body.postUrl);
        return reply(['VERIFIED','HOLDING','RETURNED'].includes(result)?200:result==='RETRY'?503:result==='RATE_LIMITED'?429:422,result);
      }
      if(body.component!=='BASE'||!Number.isSafeInteger(body.round)||body.round<2) return reply(400,'INVALID_ROUND');
      const round=await supabaseAdmin.rpc('multilevel_preview_request_wallet_v2',{
        p_network:network,p_round_id:body.round,p_wallet:wallet,
      });
      if(round.error) return reply(503,'CLAIM_UNAVAILABLE');
      // Pay now instead of at the next scheduled minute. The answer does not wait for it.
      if(round.data==='RESERVED') after(()=>sendClaimNow(network,body.round,wallet));
      return ['RESERVED','ALREADY_RECORDED'].includes(round.data)?reply(200,round.data):reply(404,'UNAVAILABLE');
    }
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
