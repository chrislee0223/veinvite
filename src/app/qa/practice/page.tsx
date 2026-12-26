import { notFound } from 'next/navigation';

import { isLocale } from '@/lib/i18n/locales';
import { PracticeHome } from '@/qa/practice/PracticeHome';
import { isPracticeSituation } from '@/qa/practice/situations';

export const dynamic = 'force-dynamic';

export default async function QaPracticePage({
  searchParams,
}: {
  searchParams: Promise<{ situation?: string; locale?: string }>;
}) {
  const { situation, locale } = await searchParams;
  if (!isPracticeSituation(situation)) notFound();
  return <PracticeHome situation={situation} locale={isLocale(locale) ? locale : 'ko'} />;
}
