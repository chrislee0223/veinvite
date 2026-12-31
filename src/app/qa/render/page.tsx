import { LocalizedLegalPage } from '@/components/LocalizedLegalPage';
import { PreviewV2Provider } from '@/components/PreviewV2';
import { isLocale } from '@/lib/i18n/locales';
import {PreviewRoundPool} from '@/components/PreviewRoundPool';
import {PreviewNetworkStats} from '@/components/PreviewRewardPanels';
import {PreviewRanks} from '@/components/PreviewRanks';
import { QaScenarioRenderer } from '@/qa/QaScenarioRenderer';
import { QaRoundRewardHome } from '@/qa/QaRoundRewardHome';
import { QaVoteRecovery } from '@/qa/QaVoteRecovery';
import { QaLegacyInviteStateHarness } from '@/qa/QaLegacyInviteStateHarness';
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
  const locale = params.locale && isLocale(params.locale) ? params.locale : 'en';
  if (process.env.VEINVITE_QA_STUDIO === 'true') {
    if (params.scenario === 'member-recovery-vote') return <QaVoteRecovery locale={locale} />;
    if (params.scenario === 'member-recovery-sync') return <QaLegacyInviteStateHarness locale={locale} stateId="LEG-MISSION-0-3" recovery="sync" />;
    if (params.scenario === 'member-recovery-ballot') return <QaLegacyInviteStateHarness locale={locale} stateId="LEG-VOTE-READY" recovery="ballot" />;
    if (params.scenario === 'member-recovery-claim') return <QaLegacyInviteStateHarness locale={locale} stateId="LEG-ELIGIBILITY-CHECKING" recovery="claim" />;
  }
  if(process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='pool-watch-v2'){
    const wallet='0x'+'1'.repeat(40);
    return <main style={{maxWidth:420}}>
      <PreviewRoundPool locale={locale}/>
      <PreviewNetworkStats wallet={wallet} root={wallet} locale={locale}/>
    </main>;
  }
  if(process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='reward-panels-v2') {
    const wallet='0x'+'1'.repeat(40);
    return <main style={{width:'100%',maxWidth:480,padding:12,boxSizing:'border-box',background:'#081521',color:'white'}}>
      <PreviewRoundPool locale={locale} fixture={{round:128,state:'READY',pool:'1000000000000000000000',successes:2,closes:'2030-01-01'}}/>
      <PreviewNetworkStats wallet={wallet} root={wallet} locale={locale}/>
      <PreviewRanks locale={locale}/>
    </main>;
  }
  if(process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='pool-states-v2') {
    return <main style={{width:'100%',maxWidth:480,padding:12,boxSizing:'border-box',background:'#081521',color:'white'}}>
      <PreviewRoundPool locale={locale} fixture={{round:131,state:'READY',sharedBefore:true,pool:'0',successes:0,closes:'2030-01-01'}}/>
      <PreviewRoundPool locale={locale} fixture={{round:132,state:'CHECKING',pool:null,expected:'123456780000000000000000',successes:1200,closes:'2030-01-01'}}/>
    </main>;
  }
  if (process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='terms-v2') {
    return <PreviewV2Provider enabled><LocalizedLegalPage kind="terms" /></PreviewV2Provider>;
  }
  if (process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='round-reward-home-v2') return <QaRoundRewardHome />;
  if (process.env.VEINVITE_QA_STUDIO==='true' && params.scenario==='multilevel-claims') {
    return <MultilevelClaims wallet={'0x'+'1'.repeat(40)} locale={locale} />;
  }

  return (
    <QaScenarioRenderer
      scenarioId={params.scenario ?? 'invite-landing-ko-mobile'}
      localeOverride={params.locale ?? null}
    />
  );
}
