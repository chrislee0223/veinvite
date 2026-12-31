import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { capturePostHogEvent } from '@/lib/posthogAnalyticsServer';

/** Rough kind of browser. X asks for a new login inside a wallet app, so this explains most failures. */
export function xConnectBrowser(userAgent: string) {
  if (/veworld/iu.test(userAgent)) return 'veworld';
  if (/android/iu.test(userAgent)) return /; wv\)/u.test(userAgent) ? 'android_in_app' : 'android_browser';
  if (/iphone|ipad|ipod/iu.test(userAgent)) return /safari\//iu.test(userAgent) ? 'ios_browser' : 'ios_in_app';
  return 'other';
}

/**
 * Keeps how each X connection went, because the server log is gone after an hour.
 * The start and the return of one attempt share an id made from its random state.
 * Never pass a wallet, an invite code or a token. A record that fails must not stop the person.
 */
export async function recordXConnect(
  request: NextRequest, event: 'x_connect_started' | 'x_connect_finished',
  status: string, detail: string, state: string | null,
) {
  try {
    await capturePostHogEvent({
      event,
      distinctId: state
        ? createHash('sha256').update(`veinvite-x-connect\n${state}`).digest('hex')
        : randomUUID(),
      properties: {
        status,
        detail: detail.replace(/[^a-z0-9_]/giu, '').slice(0, 60),
        browser: xConnectBrowser(request.headers.get('user-agent') ?? ''),
      },
    });
  } catch {
    // Best effort only.
  }
}
