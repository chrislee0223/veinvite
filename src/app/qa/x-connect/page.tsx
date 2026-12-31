import { XConnectPage } from '@/components/XConnectPage';
import { isLocale } from '@/lib/i18n/locales';

// The real page with sample values. QA access is enforced by the /qa layout and proxy.
export const dynamic = 'force-dynamic';

export default async function QaXConnectPage({ searchParams }: {
  searchParams: Promise<{ locale?: string; state?: string; problem?: string }>;
}) {
  const { locale, state, problem } = await searchParams;
  return <XConnectPage
    locale={isLocale(locale) ? locale : 'en'}
    state={state === 'connected' || state === 'expired' ? state : 'ready'}
    wallet="0x1234…abcd" startUrl="#start" intentUrl="https://x.com/intent/post?text=sample" problem={problem ?? null}
  />;
}
