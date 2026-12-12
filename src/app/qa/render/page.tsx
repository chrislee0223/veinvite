import { QaScenarioRenderer } from '@/qa/QaScenarioRenderer';
import { MultilevelClaims } from '@/components/MultilevelClaims';

export const dynamic = 'force-dynamic';

type QaRenderPageProps = {
  searchParams: Promise<{
    scenario?: string;
    locale?: string;
  }>;
};

export default async function QaRenderPage({ searchParams }: QaRenderPageProps) {
  const params = await searchParams;
  if (process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='multilevel-claims') {
    return <MultilevelClaims wallet={'0x'+'1'.repeat(40)} korean={params.locale==='ko'} />;
  }

  return (
    <QaScenarioRenderer
      scenarioId={params.scenario ?? 'invite-landing-ko-mobile'}
      localeOverride={params.locale ?? null}
    />
  );
}
