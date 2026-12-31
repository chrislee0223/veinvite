import { XConnectPage } from '@/components/XConnectPage';
import { isLocale } from '@/lib/i18n/locales';

// The real page with sample values. QA access is enforced by the /qa layout and proxy.
export const dynamic = 'force-dynamic';

export default async function QaXConnectPage({ searchParams }: {
  searchParams: Promise<{ locale?: string; state?: string; problem?: string; share?: string }>;
}) {
  const { locale, state, problem, share } = await searchParams;
  const intent = new URL('https://x.com/intent/post');
  intent.searchParams.set('text', 'A mock reward 🎉\n\n#B3TR #VeBetterDAO #VeChain #Web3 #Crypto');
  intent.searchParams.set('url', 'https://veinvite.vercel.app/s/abcdefghijklmnop?xp=12345678-1234-4123-8123-123456789012');
  return <XConnectPage
    locale={isLocale(locale) ? locale : 'en'}
    state={state === 'connected' || state === 'expired' ? state : 'ready'}
    wallet="0x1234…abcd" startUrl="#start" intentUrl={share === "missing" ? null : share ? intent.toString() : "https://x.com/intent/post?text=sample"}
    shareDeadline={share === "expired" ? "2000-01-01T00:00:00Z" : share ? "2099-01-01T00:00:00Z" : undefined} problem={problem ?? null}
  />;
}
