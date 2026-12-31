import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { XConnectPage } from '@/components/XConnectPage';
import { readXBrowserLink } from '@/lib/rewards/rewardXConnectLink';
import { readXConnectShare } from '@/lib/rewards/rewardXConnectShare';
import { xOAuthConfig } from '@/lib/rewards/rewardXPromotionOAuth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Connect X | VeInvite',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default async function Page({ searchParams }: {
  searchParams: Promise<{ t?: string | string[]; xConnect?: string | string[] }>;
}) {
  const [{ t, xConnect }, requestHeaders] = await Promise.all([searchParams, headers()]);
  const token = typeof t === 'string' ? t : null;
  const config = xOAuthConfig(`https://${requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host') ?? ''}`);
  const link = config && readXBrowserLink(token, config.stateSecret);
  if (!link) return <XConnectPage state="expired" />;
  const share = await readXConnectShare(link).catch(error => {
    console.error('X connect page could not be read', error instanceof Error ? error.message : 'unknown');
    return null;
  });
  return <XConnectPage
    state={share?.connected ? 'connected' : 'ready'}
    wallet={`${link.wallet.slice(0, 6)}…${link.wallet.slice(-4)}`}
    startUrl={`/api/rewards/x-promotion/x-connect/start?t=${encodeURIComponent(token!)}`}
    intentUrl={share?.intentUrl ?? null}
    shareDeadline={share?.shareDeadline}
    problem={typeof xConnect === 'string' && xConnect !== 'connected' ? xConnect : null}
  />;
}
