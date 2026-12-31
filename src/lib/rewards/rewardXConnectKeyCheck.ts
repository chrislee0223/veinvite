import 'server-only';
import { randomBytes } from 'node:crypto';
import { capturePostHogEvent } from '@/lib/posthogAnalyticsServer';
import { xOAuthConfig, xTokenRequest } from './rewardXPromotionOAuth';

/**
 * Asks X to exchange a made-up code. X refuses the code when our keys are right, and refuses
 * our keys when they are not, so a broken key shows before a person meets it. Nothing is billed:
 * no post or profile is read.
 */
export async function checkXConnectKeys(): Promise<'ACCEPTED' | 'REFUSED' | 'UNKNOWN' | 'NOT_CONFIGURED'> {
  // The worker may run on a deployment address, so the registered address is the reference here.
  const config = xOAuthConfig(process.env.X_OAUTH_REDIRECT_URI?.trim() ?? '');
  if (!config) return 'NOT_CONFIGURED';
  let status = 0;
  let code = 'none';
  try {
    const response = await fetch('https://api.x.com/2/oauth2/token', {
      ...xTokenRequest(config, randomBytes(32).toString('base64url'), randomBytes(48).toString('base64url')),
      cache: 'no-store', signal: AbortSignal.timeout(8_000),
    });
    status = response.status;
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    if (typeof body?.error === 'string') code = body.error.replace(/[^a-z_]/giu, '').slice(0, 40);
  } catch {
    // Unreachable X says nothing about the keys.
  }
  const result = status === 401 || status === 403 || ['invalid_client', 'unauthorized_client'].includes(code)
    ? 'REFUSED' as const
    : status === 400 && ['invalid_request', 'invalid_grant'].includes(code) ? 'ACCEPTED' as const : 'UNKNOWN' as const;
  await capturePostHogEvent({
    event: 'x_connect_key_check', distinctId: 'veinvite-x-connect-key-check',
    properties: { result, http_status: status, code },
  });
  return result;
}
