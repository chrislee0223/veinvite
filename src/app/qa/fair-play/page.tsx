import { isLocale } from '@/lib/i18n/locales';
import type { RestrictionCause } from '@/lib/sybil/v2/restrictionCause';
import { QaFairPlay } from '@/qa/QaFairPlay';

const CAUSES: readonly RestrictionCause[] = ['COINS', 'FUNDED', 'GATHERING', 'BROWSER', 'TOGETHER'];

export const dynamic = 'force-dynamic';

export default async function QaFairPlayPage({
  searchParams,
}: {
  searchParams: Promise<{ cause?: string; locale?: string }>;
}) {
  const { cause, locale } = await searchParams;
  return <QaFairPlay locale={isLocale(locale) ? locale : 'ko'}
    cause={CAUSES.find(item => item === cause) ?? null} />;
}
