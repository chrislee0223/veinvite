import {PreviewRoundPool} from '@/components/PreviewRoundPool';
import {PreviewNetworkStats} from '@/components/PreviewRewardPanels';
import {PreviewRanks} from '@/components/PreviewRanks';
import { QaScenarioRenderer } from '@/qa/QaScenarioRenderer';
import { QaRoundRewardHome } from '@/qa/QaRoundRewardHome';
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
  if(process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='pool-watch-v2'){
    const wallet='0x'+'1'.repeat(40);
    return <main style={{maxWidth:420}}>
      <PreviewRoundPool korean={params.locale==='ko'}/>
      <PreviewNetworkStats wallet={wallet} root={wallet} ko={params.locale==='ko'}/>
    </main>;
  }
  if(process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='reward-panels-v2') {
    const ko=params.locale==='ko';
    const wallet='0x'+'1'.repeat(40);
    return <main style={{width:'100%',maxWidth:480,padding:12,boxSizing:'border-box',background:'#081521',color:'white'}}>
      <PreviewRoundPool korean={ko} fixture={{round:128,state:'READY',pool:'1000000000000000000000',successes:2,closes:'2030-01-01'}}/>
      <PreviewNetworkStats wallet={wallet} root={wallet} ko={ko}/>
      <PreviewRanks ko={ko}/>
    </main>;
  }
  if (process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='round-reward-home-v2') return <QaRoundRewardHome />;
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
