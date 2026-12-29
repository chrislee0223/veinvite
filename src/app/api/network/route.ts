import { NextRequest, NextResponse } from 'next/server';

import { buildNetworkCanaryFixture } from '@/lib/networkCanaryFixture';
import {
  canUseNetworkPublicLayout,
  canUseNetworkSurface,
  isNetworkCanaryWallet,
} from '@/lib/networkRuntimeServer';
import {
  readPublishedNetworkLayout,
} from '@/lib/networkPublishedLayoutServer';
import type {
  PublishedNetworkLayoutSnapshot,
} from '@/lib/networkPublishedLayout';
import { withFriendActivity } from '@/lib/networkFriendActivity';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import { previewV2Network } from '@/lib/rewards/multilevelPreviewDemand';
import { normalizeAddress } from '@/lib/serverStore';
import { supabaseAdmin } from '@/lib/supabaseServer';
import {
  requireWalletSession,
  WalletAuthenticationError,
} from '@/lib/walletAuthServer';

type NetworkRpcError =
  | 'INVALID_WALLET'
  | 'FOCUS_NOT_IN_NETWORK'
  | 'NETWORK_DISABLED';

type NetworkApiErrorCode =
  | 'WALLET_REQUIRED'
  | 'INVALID_WALLET'
  | 'INVALID_FOCUS_WALLET'
  | 'NETWORK_DISABLED'
  | 'FOCUS_NOT_IN_NETWORK'
  | 'NETWORK_TIMEOUT'
  | 'NETWORK_LOAD_FAILED';

type NetworkMemberStatus = 'IN_PROGRESS' | 'QUALIFIED' | 'REWARDED';

type NetworkChild = {
  wallet: string;
  status: NetworkMemberStatus;
  joinedAt: string | null;
  network: number;
  direct: number;
  qualified: number;
  depth: number;
};

type NetworkSearchResult = {
  wallet: string;
  parentWallet: string | null;
  depth: number;
};

type NetworkPayload = {
  error?: NetworkRpcError;
  rootWallet?: string;
  focusWallet?: string;
  focusDepth?: number;
  invitedBy?: string | null;
  breadcrumb?: string[];
  summary?: {
    network: number;
    direct: number;
    qualified: number;
      depth: number;
  };
  children?: NetworkChild[];
  searchResults?: NetworkSearchResult[];
  depthLimitReached?: boolean;
  publishedLayout?: PublishedNetworkLayoutSnapshot | null;
  publicLayoutPublishingEnabled?: boolean;
};

const NETWORK_RPC_TIMEOUT_MS = 5_000;
const ACTIVITY_TIMEOUT_MS = 1_500;

/** Only colours the picture, so the network never waits long for it and never fails because of it. */
async function readFriendActivity(wallet: string): Promise<unknown> {
  const network = previewV2Network();
  if (!network) return null;
  try {
    const { data, error } = await supabaseAdmin
      .rpc('multilevel_preview_friends_v2', { p_network: network, p_wallet: wallet.toLowerCase() })
      .abortSignal(AbortSignal.timeout(ACTIVITY_TIMEOUT_MS));
    return error ? null : data;
  } catch {
    return null;
  }
}

function walletAuthResponse(error: unknown): NextResponse | null {
  if (!(error instanceof WalletAuthenticationError)) return null;
  return NextResponse.json(
    { error: error.message },
    {
      status: error.status,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}

function networkError(
  code: NetworkApiErrorCode,
  message: string,
  status: number,
): NextResponse {
  return NextResponse.json(
    { code, error: message },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
}

function normalizeOptionalWallet(value: string | null): string | null {
  if (!value) return null;
  try {
    return normalizeAddress(value);
  } catch {
    return null;
  }
}

function normalizeSearch(value: string | null): string {
  if (!value) return '';
  return value
    .trim()
    .toLowerCase()
    .replace(/[^0-9a-fx]/g, '')
    .slice(0, 42);
}

async function attachPublishedLayout({
  rootWallet,
  focusWallet,
  payload,
  enabled,
}: {
  rootWallet: string;
  focusWallet: string;
  payload: NetworkPayload;
  enabled: boolean;
}): Promise<NetworkPayload> {
  if (!enabled) {
    return {
      ...payload,
      publicLayoutPublishingEnabled: false,
    };
  }

  try {
    const publishedLayout =
      await readPublishedNetworkLayout({
        rootWallet,
        focusWallet,
        allowedWallets: (payload.children ?? [])
          .map((child) => child.wallet),
        allowedSlotIds: [1, 2],
      });

    return {
      ...payload,
      publishedLayout,
      publicLayoutPublishingEnabled: true,
    };
  } catch (error) {
    console.error(
      'Failed to read published Network layout:',
      error,
    );
    return {
      ...payload,
      publicLayoutPublishingEnabled: true,
    };
  }
}

export async function GET(request: NextRequest) {
  const walletParam = request.nextUrl.searchParams.get('wallet');
  if (!walletParam) {
    return networkError('WALLET_REQUIRED', 'wallet query parameter is required', 400);
  }

  let rootWallet: string;
  try {
    rootWallet = normalizeAddress(walletParam);
  } catch {
    return networkError('INVALID_WALLET', 'Invalid wallet address.', 400);
  }

  try {
    await requireWalletSession({ request, expectedWallet: rootWallet });
  } catch (error) {
    const response = walletAuthResponse(error);
    if (response) return response;
    console.error('Failed to validate network wallet session:', error);
    return networkError(
      'NETWORK_LOAD_FAILED',
      'Failed to validate wallet verification.',
      500,
    );
  }

  const focusParam = request.nextUrl.searchParams.get('focus');
  const focusWallet = focusParam
    ? normalizeOptionalWallet(focusParam)
    : rootWallet;

  if (!focusWallet) {
    return networkError('INVALID_FOCUS_WALLET', 'Invalid focus wallet address.', 400);
  }

  const search = normalizeSearch(request.nextUrl.searchParams.get('q'));
  const isSearch = search.length >= 3;
  // Four small independent reads: asked for together, judged in the same order as before.
  const [rateLimitResponse, surfaceEnabled, canaryWallet, publicLayoutEnabled] = await Promise.all([
    enforceRateLimits([
      {
        scope: isSearch ? 'network_search_wallet' : 'network_read_wallet',
        subject: rootWallet,
        limit: isSearch ? 24 : 90,
        windowSeconds: 60,
      },
    ]),
    canUseNetworkSurface('my', rootWallet),
    isNetworkCanaryWallet(rootWallet),
    canUseNetworkPublicLayout(rootWallet),
  ]);
  if (rateLimitResponse) return rateLimitResponse;

  // Resolve OFF/CANARY/ON before any chain request or recursive graph work.
  // Missing/unreadable configuration and missing canary membership fail closed.
  if (!surfaceEnabled) {
    return networkError(
      'NETWORK_DISABLED',
      'Network is temporarily unavailable.',
      503,
    );
  }


  // Canary wallets exercise the exact same production React runtime as every
  // other wallet. Only the server-side graph data is synthetic, so camera,
  // gestures, navigation and layout cannot diverge into a second UI version.
  if (canaryWallet) {
    const payload = buildNetworkCanaryFixture(rootWallet, focusWallet, search, null);
    if (payload.error === 'FOCUS_NOT_IN_NETWORK') {
      return networkError(
        'FOCUS_NOT_IN_NETWORK',
        'That wallet is not in your VeInvite network.',
        404,
      );
    }
    const responsePayload = isSearch
      ? {
          ...(payload as NetworkPayload),
          publicLayoutPublishingEnabled: publicLayoutEnabled,
        }
      : await attachPublishedLayout({
          rootWallet,
          focusWallet,
          payload: payload as NetworkPayload,
          enabled: publicLayoutEnabled,
        });
    return NextResponse.json(responsePayload, {
      headers: {
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const activityRead = isSearch ? null : readFriendActivity(focusWallet);
  const rpcController = new AbortController();
  const rpcTimer = setTimeout(
    () => rpcController.abort(),
    NETWORK_RPC_TIMEOUT_MS,
  );

  let rpcResult: Awaited<ReturnType<typeof supabaseAdmin.rpc>>;
  try {
    rpcResult = await supabaseAdmin
      .rpc(
        'read_referral_network_focus_v2',
        {
          p_root_wallet: rootWallet,
          p_focus_wallet: focusWallet,
          p_search: isSearch ? search : null,
          p_round_id: null,
          p_round_start_at: null,
          p_round_end_at: null,
        },
      )
      .abortSignal(rpcController.signal);
  } catch (error) {
    if (rpcController.signal.aborted) {
      console.warn('Network recursive read timed out.', { rootWallet });
      return networkError(
        'NETWORK_TIMEOUT',
        'Network took too long to load.',
        503,
      );
    }
    console.error('Failed to load referral network:', error);
    return networkError('NETWORK_LOAD_FAILED', 'Failed to load network.', 500);
  } finally {
    clearTimeout(rpcTimer);
  }

  const { data, error } = rpcResult;
  if (error) {
    if (rpcController.signal.aborted) {
      console.warn('Network recursive read timed out.', { rootWallet });
      return networkError(
        'NETWORK_TIMEOUT',
        'Network took too long to load.',
        503,
      );
    }
    console.error('Failed to load referral network:', error);
    return networkError('NETWORK_LOAD_FAILED', 'Failed to load network.', 500);
  }

  const payload = (data ?? {}) as NetworkPayload;
  if (payload.error === 'NETWORK_DISABLED') {
    return networkError(
      'NETWORK_DISABLED',
      'Network is temporarily unavailable.',
      503,
    );
  }
  if (payload.error === 'FOCUS_NOT_IN_NETWORK') {
    return networkError(
      'FOCUS_NOT_IN_NETWORK',
      'That wallet is not in your VeInvite network.',
      404,
    );
  }
  if (payload.error === 'INVALID_WALLET') {
    return networkError('INVALID_WALLET', 'Invalid wallet address.', 400);
  }

  if (payload.children?.length && activityRead) {
    payload.children = withFriendActivity(payload.children, await activityRead);
  }

  const responsePayload = isSearch
    ? {
        ...payload,
        publicLayoutPublishingEnabled: publicLayoutEnabled,
      }
    : await attachPublishedLayout({
        rootWallet,
        focusWallet,
        payload,
        enabled: publicLayoutEnabled,
      });

  return NextResponse.json(responsePayload, {
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
