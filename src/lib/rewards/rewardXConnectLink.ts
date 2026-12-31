import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isXConnectReference } from './rewardXPromotionOAuth';

/**
 * Lets the holder of a wallet login finish the X connection in another browser. Inside a wallet app
 * X asks for a fresh login, which often fails there. The link can only connect an X account to the
 * wallet that asked for it: it opens no other page and moves nothing. It ends after 30 minutes, and
 * a wallet that has an X account can never be given another.
 */
export const X_BROWSER_LINK_MINUTES = 30;
export type XBrowserLink = { wallet: string; reference: string };

const sign = (body: string, secret: string) =>
  // The label keeps this signature apart from the one on the login cookie.
  createHmac('sha256', secret).update(`x-browser-link\n${body}`).digest();

export function createXBrowserLink({ wallet, reference }: XBrowserLink, secret: string, now = Date.now()) {
  const body = Buffer.from(JSON.stringify([wallet, reference, now + X_BROWSER_LINK_MINUTES * 60_000])).toString('base64url');
  return `${body}.${sign(body, secret).toString('base64url')}`;
}

export function readXBrowserLink(token: string | null | undefined, secret: string, now = Date.now()): XBrowserLink | null {
  if (!token || token.length > 600 || !/^[\w-]+\.[\w-]+$/u.test(token)) return null;
  const [body, mac] = token.split('.');
  const expected = sign(body, secret);
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const [wallet, reference, ends] = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown[];
    if (typeof wallet !== 'string' || !/^0x[0-9a-f]{40}$/u.test(wallet) ||
      typeof reference !== 'string' || !isXConnectReference(reference) ||
      typeof ends !== 'number' || !Number.isSafeInteger(ends) || ends <= now) return null;
    return { wallet, reference };
  } catch {
    return null;
  }
}
