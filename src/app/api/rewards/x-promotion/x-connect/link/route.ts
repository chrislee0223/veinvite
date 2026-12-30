import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import { createXBrowserLink } from '@/lib/rewards/rewardXConnectLink';
import { isXConnectReference, xOAuthConfig } from '@/lib/rewards/rewardXPromotionOAuth';
import { requireWalletSession, WalletAuthenticationError } from '@/lib/walletAuthServer';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

/** The link a member opens in their usual browser. Whether the reward is still open is checked when it is used. */
export async function POST(request: NextRequest) {
  const config = xOAuthConfig(request.nextUrl.origin);
  if (!config) return NextResponse.json({ error: 'UNAVAILABLE' }, { status: 503, headers: NO_STORE });
  try {
    const wallet = (await requireWalletSession({ request })).walletAddress.toLowerCase();
    const body = await request.json().catch(() => null) as { reference?: unknown } | null;
    const reference = typeof body?.reference === 'string' ? body.reference : '';
    if (!isXConnectReference(reference)) {
      return NextResponse.json({ error: 'INVALID_REFERENCE' }, { status: 400, headers: NO_STORE });
    }
    const blocked = await enforceRateLimits([
      { scope: 'x_promotion_browser_link_wallet', subject: wallet, limit: 20, windowSeconds: 600 },
    ]);
    if (blocked) return blocked;
    const url = new URL('/x-connect', request.nextUrl.origin);
    url.searchParams.set('t', createXBrowserLink({ wallet, reference }, config.stateSecret));
    return NextResponse.json({ url: url.toString() }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof WalletAuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    }
    console.error('X browser link failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'UNAVAILABLE' }, { status: 500, headers: NO_STORE });
  }
}
