import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import {
  createXConnectState, isXConnectReference, signXConnectState, xAuthorizationUrl,
  xConnectCookieOptions, xOAuthConfig, X_OAUTH_COOKIE,
} from '@/lib/rewards/rewardXPromotionOAuth';
import { readXBrowserLink } from '@/lib/rewards/rewardXConnectLink';
import { recordXConnect } from '@/lib/rewards/rewardXConnectRecord';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { requireWalletSession, WalletAuthenticationError } from '@/lib/walletAuthServer';

export const dynamic = 'force-dynamic';

async function start(request: NextRequest) {
  const config = xOAuthConfig(request.nextUrl.origin);
  if (!config) return NextResponse.json(
    { error: 'X account connection has not been configured.' },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
  // From the page opened in another browser: the signed link stands in for the wallet login.
  const browserLink = request.nextUrl.searchParams.get('t');
  const linked = readXBrowserLink(browserLink, config.stateSecret);
  if (browserLink !== null && !linked) return NextResponse.json(
    { error: 'This link has expired.' },
    { status: 401, headers: { 'Cache-Control': 'no-store' } },
  );
  const reference = linked?.reference ?? request.nextUrl.searchParams.get('inviteCode')?.trim() ?? '';
  const inviteCode = reference.startsWith('ml:') ? reference : reference.toUpperCase();
  if (!isXConnectReference(inviteCode)) return NextResponse.json(
    { error: 'Invalid invite code.' },
    { status: 400, headers: { 'Cache-Control': 'no-store' } },
  );

  try {
    const wallet = linked?.wallet ?? (await requireWalletSession({ request })).walletAddress.toLowerCase();
    const blocked = await enforceRateLimits([
      { scope: 'x_promotion_oauth_start_wallet', subject: wallet, limit: 5, windowSeconds: 600 },
      { scope: 'x_promotion_oauth_start_invite', subject: inviteCode, limit: 5, windowSeconds: 600 },
    ]);
    if (blocked) return blocked;

    const opportunity = inviteCode.startsWith('ml:')
      ? await (await import('@/lib/rewards/multilevelPreviewX')).previewConnectOffer(wallet, inviteCode)
      : await supabaseAdmin
      .from('reward_x_promotion_opportunities')
      .select('recipient_wallet,post_deadline_at')
      .eq('invite_code', inviteCode).maybeSingle();
    if (opportunity.error) throw new Error('X promotion opportunity lookup failed.');
    if (!opportunity.data ||
      opportunity.data.recipient_wallet !== wallet ||
      Date.parse(opportunity.data.post_deadline_at) <= Date.now()
    ) return NextResponse.json(
      { error: 'No active X promotion belongs to the verified wallet.' },
      { status: 409, headers: { 'Cache-Control': 'no-store' } },
    );

    // Read-only service-role readiness guard. Do not send users through X
    // OAuth or consume paid API reads when the database cannot persist
    // an authenticated binding (the former Production 42501 failure).
    const writeReady = await supabaseAdmin.rpc(
      'reward_x_promotion_oauth_write_ready_v1',
    );
    if (writeReady.error || writeReady.data !== true) {
      console.error('X OAuth binding storage is unavailable.');
      return NextResponse.json(
        { error: 'X account connection is temporarily unavailable.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const state = createXConnectState(wallet, inviteCode, linked && browserLink ? browserLink : undefined);
    const response = NextResponse.redirect(xAuthorizationUrl(config, state));
    response.cookies.set(
      X_OAUTH_COOKIE, signXConnectState(state, config.stateSecret), xConnectCookieOptions(),
    );
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    await recordXConnect(request, 'x_connect_started', 'sent_to_x', 'none', state.state);
    return response;
  } catch (error) {
    if (error instanceof WalletAuthenticationError) return NextResponse.json(
      { error: error.message },
      { status: error.status, headers: { 'Cache-Control': 'no-store' } },
    );
    console.error('X OAuth start failed', error);
    return NextResponse.json({ error: 'Unable to start X account connection.' }, {
      status: 500, headers: { 'Cache-Control': 'no-store' },
    });
  }
}

export async function GET(request: NextRequest) {
  const response = await start(request);
  if (response.status < 400) return response;
  await recordXConnect(request, 'x_connect_started', 'refused', `http_${response.status}`, null);
  // This address is opened as a page. A person must land in the app with a message, not on raw data.
  if (!request.headers.get('accept')?.includes('text/html')) return response;
  const link = request.nextUrl.searchParams.get('t');
  const home = new URL(link ? '/x-connect' : '/', request.nextUrl.origin);
  if (link) home.searchParams.set('t', link);
  home.searchParams.set('xConnect', response.status === 409 ? 'offer' : response.status === 401 ? 'wallet' : 'unavailable');
  const back = NextResponse.redirect(home);
  back.headers.set('Cache-Control', 'no-store');
  return back;
}
