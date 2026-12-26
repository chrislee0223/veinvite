import { PreviewV2Provider } from '@/components/PreviewV2';
import { QaKnownStateRenderer } from '@/qa/QaKnownStateRenderer';

export const dynamic = 'force-dynamic';

type QaStatePageProps = {
  searchParams: Promise<{
    state?: string;
    locale?: string;
    v2?: string;
  }>;
};

export default async function QaStatePage({ searchParams }: QaStatePageProps) {
  const params = await searchParams;

  return (
    <PreviewV2Provider enabled={params.v2 === '1'}>
    <QaKnownStateRenderer
      stateId={params.state ?? 'PRI-LANDING'}
      localeOverride={params.locale ?? null}
    />
    </PreviewV2Provider>
  );
}
