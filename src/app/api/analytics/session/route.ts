import { createHash } from 'node:crypto';

import { NextRequest, NextResponse } from 'next/server';

import { isLocale } from '@/lib/i18n/locales';
import { capturePostHogEvent } from '@/lib/posthogAnalyticsServer';
import {
  enforceRateLimits,
  getClientIpSubject,
} from '@/lib/rateLimitServer';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { getWalletSession } from '@/lib/walletAuthServer';

export const dynamic = 'force-dynamic';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USAGE_VIEWS = new Set([
  'home',
  'guide',
  'leaderboard',
  'settings',
  'invite_landing',
  'privacy',
  'terms',
  'other',
]);
const EVENT_KINDS = new Set([
  'start',
  'pageview',
  'heartbeat',
  'end',
  'wallet_authenticated',
]);
const DEVICE_BUCKETS = new Set([
  'mobile',
  'tablet',
  'desktop',
]);
const ACQUISITION_SOURCES = new Set([
  'direct',
  'x',
  'telegram',
  'search',
  'vechain',
  'other',
]);
const BOT_USER_AGENT_PATTERN = /(?:bot|crawler|spider|slurp|headless|facebookexternalhit|twitterbot|discordbot|slackbot|telegrambot|whatsapp)/i;

function noStore(status = 204) {
  return new NextResponse(null, {
    status,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}

function requestHasSameOrigin(
  request: NextRequest,
): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;

  try {
    return (
      new URL(origin).origin ===
      request.nextUrl.origin
    );
  } catch {
    return false;
  }
}

function shouldIgnoreRequest(
  request: NextRequest,
): boolean {
  if (
    process.env.VERCEL_ENV !== 'production'
  ) {
    return true;
  }
  const userAgent =
    request.headers.get('user-agent') ?? '';
  return BOT_USER_AGENT_PATTERN.test(
    userAgent,
  );
}

function visitorKey(
  visitorId: string,
): string {
  return createHash('sha256')
    .update(
      `veinvite-usage-daily-visitor-v2\n${visitorId.toLowerCase()}`,
      'utf8',
    )
    .digest('hex');
}

function readBodyRecord(
  value: unknown,
): Record<string, unknown> | null {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return null;
  }
  return value as Record<string, unknown>;
}

async function excludeAdminVisitor(
  walletAddress: string,
  hashedVisitor: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('analytics_excluded_wallets')
    .select('wallet_address')
    .eq(
      'wallet_address',
      walletAddress.trim().toLowerCase(),
    )
    .eq('active', true)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Analytics exclusion policy could not be checked: ${error.message}`,
    );
  }

  if (!data) return false;

  const { error: exclusionError } =
    await supabaseAdmin.rpc(
      'exclude_app_usage_visitor',
      {
        p_visitor_key: hashedVisitor,
      },
    );

  if (exclusionError) {
    throw new Error(
      `Admin usage visitor could not be excluded: ${exclusionError.message}`,
    );
  }

  return true;
}

export async function POST(
  request: NextRequest,
) {
  if (shouldIgnoreRequest(request)) {
    return noStore();
  }

  if (!requestHasSameOrigin(request)) {
    return noStore(403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return noStore(400);
  }

  const record = readBodyRecord(body);
  if (!record) return noStore(400);

  const kind =
    typeof record.kind === 'string'
      ? record.kind
      : '';
  const rawVisitorId =
    typeof record.visitorId === 'string'
      ? record.visitorId.trim()
      : '';
  const sessionId =
    typeof record.sessionId === 'string'
      ? record.sessionId.trim()
      : '';
  const view =
    typeof record.view === 'string'
      ? record.view
      : '';
  const locale = record.locale;
  const device =
    typeof record.device === 'string'
      ? record.device
      : '';
  const source =
    typeof record.source === 'string'
      ? record.source
      : '';
  const activeDeltaSeconds = Number(
    record.activeDeltaSeconds,
  );
  const returningVisitor =
    record.returningVisitor;

  if (
    !EVENT_KINDS.has(kind) ||
    !UUID_PATTERN.test(rawVisitorId) ||
    !UUID_PATTERN.test(sessionId) ||
    !USAGE_VIEWS.has(view) ||
    !isLocale(locale) ||
    !DEVICE_BUCKETS.has(device) ||
    !ACQUISITION_SOURCES.has(source) ||
    !Number.isSafeInteger(
      activeDeltaSeconds,
    ) ||
    activeDeltaSeconds < 0 ||
    activeDeltaSeconds > 90 ||
    typeof returningVisitor !== 'boolean'
  ) {
    return noStore(400);
  }

  const hashedVisitor = visitorKey(
    rawVisitorId,
  );
  const ipSubject =
    getClientIpSubject(request);
  const isHeartbeat = kind === 'heartbeat';

  // The former shared usage-analytics-visitor budget is intentionally split
  // so 30-second heartbeats cannot consume the budget for real action events.
  const limited = await enforceRateLimits([
    {
      scope: isHeartbeat
        ? 'usage-analytics-heartbeat-visitor'
        : 'usage-analytics-event-visitor',
      subject: hashedVisitor,
      limit: isHeartbeat ? 180 : 300,
      windowSeconds: 60 * 60,
    },
    ipSubject
      ? {
          scope: isHeartbeat
            ? 'usage-analytics-heartbeat-ip'
            : 'usage-analytics-event-ip',
          subject: ipSubject,
          // Heartbeats run every 30 seconds. Keep their shared-IP budget
          // separate so a busy office/mobile NAT cannot suppress real actions.
          limit: isHeartbeat ? 6000 : 2400,
          windowSeconds: 60 * 60,
        }
      : null,
  ]);

  if (limited) return limited;

  let walletConnected = false;
  if (kind !== 'heartbeat') {
    try {
      const walletSession =
        await getWalletSession(request);
      walletConnected = Boolean(
        walletSession,
      );

      if (
        walletSession &&
        (await excludeAdminVisitor(
          walletSession.walletAddress,
          hashedVisitor,
        ))
      ) {
        return noStore();
      }
    } catch (error) {
      console.warn(
        'Usage analytics wallet-session/exclusion check failed:',
        error,
      );

      if (kind === 'wallet_authenticated') {
        return noStore(503);
      }
    }
  }

  // Someone who connects during the visit and stays on one screen sends only
  // heartbeats afterwards, and those do not look at the wallet session. This
  // signal is what marks the visit as connected. The wallet itself is not kept.
  const connectedNow = kind === 'wallet_authenticated';
  if (connectedNow && !walletConnected) {
    return noStore();
  }

  const { error } =
    await supabaseAdmin.rpc(
      'record_app_usage_event',
      {
        p_session_id:
          sessionId.toLowerCase(),
        p_visitor_key: hashedVisitor,
        // It adds neither a view nor time.
        p_kind: connectedNow ? 'heartbeat' : kind,
        p_view_name: view,
        p_locale: locale,
        p_device_bucket: device,
        p_acquisition_source: source,
        p_active_delta_seconds:
          connectedNow ? 0 : activeDeltaSeconds,
        p_wallet_connected:
          walletConnected,
        p_returning_visitor:
          returningVisitor,
      },
    );

  if (error) {
    console.error(
      'Usage analytics event could not be stored:',
      error,
    );
    return noStore(503);
  }

  if (connectedNow) return noStore();

  await capturePostHogEvent({
    distinctId: hashedVisitor,
    event: `veinvite_usage_${kind}`,
    properties: {
      session_id: sessionId.toLowerCase(),
      view,
      locale,
      device,
      acquisition_source: source,
      active_delta_seconds: activeDeltaSeconds,
      wallet_connected: walletConnected,
      returning_visitor: returningVisitor,
      analytics_schema_version: 1,
    },
  });

  return noStore();
}
