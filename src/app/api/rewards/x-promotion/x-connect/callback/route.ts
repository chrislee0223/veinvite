import { NextRequest, NextResponse } from 'next/server';
import { reserveXApiReadBudget } from '@/lib/rewards/rewardXPromotionApiBudget';
import {
  equalXState, readXConnectState, xOAuthConfig, xTokenRequest, X_OAUTH_COOKIE,
} from '@/lib/rewards/rewardXPromotionOAuth';
import { recordXConnect } from '@/lib/rewards/rewardXConnectRecord';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { requireWalletSession, WalletAuthenticationError } from '@/lib/walletAuthServer';

export const dynamic = 'force-dynamic';
const X_ID = /^[0-9]{1,32}$/u;
const TIMEOUT_MS = 8_000;
const NO_STORE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

type TokenResponse = { access_token?: string; token_type?: string };
type Answer<T> = { body: T | null; detail: string };
type UserResponse = { data?: { id?: string; protected?: boolean } };

function accountConflict(error: {code?:string;message?:string}) {
  return error.code==='23505'||error.message==='X_ACCOUNT_ALREADY_USED';
}

// `detail` is a fixed word or a provider code: never a wallet, an invite code or a token.
async function finish(request: NextRequest, status: string, detail = 'none') {
  await recordXConnect(request, 'x_connect_finished', status, detail,
    request.nextUrl.searchParams.get('state'));
  // Back to where it began: the app, or the page opened in another browser.
  const config = xOAuthConfig(request.nextUrl.origin);
  const link = config && readXConnectState(
    request.cookies.get(X_OAUTH_COOKIE)?.value, config.stateSecret)?.browserLink;
  const url = new URL(link ? '/x-connect' : '/', request.nextUrl.origin);
  if (link) url.searchParams.set('t', link);
  url.searchParams.set('xConnect', status);
  const response = NextResponse.redirect(url);
  // One-time verifier: remove even if token exchange or DB binding failed.
  response.cookies.set(X_OAUTH_COOKIE, '', {
    path: '/', httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax', maxAge: 0,
  });
  for (const [key, value] of Object.entries(NO_STORE)) response.headers.set(key, value);
  return response;
}

async function readJson<T>(url: string, init: RequestInit): Promise<Answer<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
    if (!response.ok) {
      const failure = await response.json().catch(() => null) as { error?: unknown } | null;
      return { body: null, detail: `http_${response.status}_${typeof failure?.error === 'string' ? failure.error : 'unknown'}` };
    }
    return { body: await response.json() as T, detail: 'none' };
  } catch {
    return { body: null, detail: 'no_answer' };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: NextRequest) {
  const config = xOAuthConfig(request.nextUrl.origin);
  if (!config) return finish(request, 'unavailable');

  const pending = readXConnectState(
    request.cookies.get(X_OAUTH_COOKIE)?.value, config.stateSecret,
  );
  const state = request.nextUrl.searchParams.get('state') ?? '';
  const code = request.nextUrl.searchParams.get('code') ?? '';

  if (!pending || !equalXState(pending.state, state) ||
      request.nextUrl.searchParams.has('error') ||
      code.length < 8 || code.length > 2048 ||
      /[\r\n]/u.test(code)
  ) return finish(request, 'invalid',
    // Which one it was tells a cancelled login from a return into another browser.
    request.nextUrl.searchParams.has('error') ? `x_${request.nextUrl.searchParams.get('error')}` :
    !request.cookies.get(X_OAUTH_COOKIE)?.value ? 'no_cookie' :
    !pending ? 'expired_cookie' :
    !equalXState(pending.state, state) ? 'other_attempt' : 'bad_code');

  try {
    // With a browser link the wallet login was proven when the link was made. The signed cookie,
    // set in this same browser, already ties this return to that wallet.
    if (!pending.browserLink) {
      const session = await requireWalletSession({ request });
      if (session.walletAddress.toLowerCase() !== pending.wallet) {
        return finish(request, 'wallet');
      }
    }
    const { network } = getVeBetterNetworkConfig();
    const verifiedOffer = pending.inviteCode.startsWith('ml:')
      ? await (await import('@/lib/rewards/multilevelPreviewX')).previewConnectOffer(pending.wallet, pending.inviteCode)
      : await supabaseAdmin
      .from('reward_x_promotion_opportunities')
      .select('recipient_wallet,policy_version')
      .eq('invite_code', pending.inviteCode)
      .eq('network', network).maybeSingle();
    if (verifiedOffer.error || verifiedOffer.data?.recipient_wallet !== pending.wallet ||
        typeof verifiedOffer.data.policy_version !== 'string' ||
        verifiedOffer.data.policy_version.length < 1 ||
        verifiedOffer.data.policy_version.length > 80) {
      return finish(request, 'offer');
    }

    // Never exchange the OAuth code or reserve a billable X User read if
    // service_role has lost its minimal identity/proof INSERT privileges.
    const writeReady = await supabaseAdmin.rpc(
      'reward_x_promotion_oauth_write_ready_v1',
    );
    if (writeReady.error || writeReady.data !== true) {
      console.error('X OAuth binding storage is unavailable.');
      return finish(request, 'unavailable');
    }

    const exchange = await readJson<TokenResponse>('https://api.x.com/2/oauth2/token',
      xTokenRequest(config, code, pending.verifier));
    const token = exchange.body;
    if (!token?.access_token || token.token_type?.toLowerCase() !== 'bearer') {
      return finish(request, 'provider', `token_${exchange.detail}`);
    }
    // Reserve at most one billable User resource before querying /users/me.
    if (!await reserveXApiReadBudget('OAUTH_USER')) {
      return finish(request, 'unavailable');
    }
    // The OAuth access token is ephemeral and is never stored in logs,
    // cookies, or the database. Only the verified X user id is retained.
    const profile = await readJson<UserResponse>(
      'https://api.x.com/2/users/me?user.fields=protected', {
        headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' },
      },
    );
    const user = profile.body;
    const authorId = user?.data?.id;
    if (!authorId || !X_ID.test(authorId)) return finish(request, 'provider', `user_${profile.detail}`);
    // Privacy is explicitly requested from X; if missing, never assume a
    // protected or partial-profile account is suitable for a public campaign.
    if (user.data?.protected !== false) return finish(request, 'private');

    const existing = await supabaseAdmin
      .from('reward_x_promotion_x_identities')
      .select('x_author_id')
      .eq('network', network)
      .eq('recipient_wallet', pending.wallet).maybeSingle();
    if (existing.error) throw new Error('X account binding lookup failed.');
    if (existing.data?.x_author_id !== undefined && existing.data.x_author_id !== authorId) {
      return finish(request, 'conflict');
    }

    if (!existing.data) {
      // Existing manual-URL identity binding may be present already. Its
      // presence alone is NOT OAuth proof; first create or verify the identity.
      const inserted = await supabaseAdmin
        .from('reward_x_promotion_x_identities')
        .insert({
          network, recipient_wallet: pending.wallet,
          x_author_id: authorId,
          policy_version: verifiedOffer.data.policy_version,
          first_verified_at: new Date().toISOString(),
        });
      if (inserted.error) {
        if (accountConflict(inserted.error)) return finish(request, 'conflict');
        throw new Error('X account binding insert failed.');
      }
    }

    // Only a completed provider OAuth flow can write this separate proof.
    // An unverified user-submitted URL must NEVER qualify for live discovery.
    const proof = await supabaseAdmin
      .from('reward_x_promotion_oauth_proofs')
      .select('x_author_id')
      .eq('network', network)
      .eq('recipient_wallet', pending.wallet)
      .maybeSingle();
    if (proof.error) throw new Error('X OAuth proof lookup failed.');
    if (proof.data) return finish(
      request, proof.data.x_author_id === authorId ? 'connected' : 'conflict',
    );

    const attested = await supabaseAdmin
      .from('reward_x_promotion_oauth_proofs')
      .insert({
        network,
        recipient_wallet: pending.wallet,
        x_author_id: authorId,
        proof_method: 'OAUTH2_PKCE',
      });
    if (attested.error) {
      if (accountConflict(attested.error)) return finish(request, 'conflict');
      throw new Error('X OAuth proof persistence failed.');
    }
    return finish(request, 'connected');
  } catch (error) {
    // The wallet login has to be there too: X may have come back into another browser.
    if (error instanceof WalletAuthenticationError) return finish(request, 'wallet', 'no_wallet_login');
    console.error('X OAuth callback could not complete', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return finish(request, 'error');
  }
}
