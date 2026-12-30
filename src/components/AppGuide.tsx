'use client';

import { FairPlayRules } from './FairPlayNotice';
import { GameIcon } from './game/GameUi';
import { AppNetworkComingSoon } from './AppNetworkComingSoon';
import {useContext} from 'react';
import {PreviewV2} from './PreviewV2';
import { AppNetworkHub } from './AppNetworkHub';
import { FAIR_PLAY_COPY } from '@/lib/i18n/fairPlayCopy';
import { GUIDE_COPY } from '@/lib/i18n/guideCopy';
import { GUIDE_ELIGIBILITY_COPY } from '@/lib/i18n/guideEligibilityCopy';
import { GUIDE_FLOW_COPY } from '@/lib/i18n/guideFlowCopy';
import { GUIDE_MISSION_STEP_COPY } from '@/lib/i18n/guideMissionStepCopy';
import { GUIDE_REWARD_STEP_COPY } from '@/lib/i18n/guideRewardStepCopy';
import { roundRewardCopy } from '@/lib/i18n/roundRewardCopy';
import '@/lib/i18n/networkNativeReview';
import type { Locale } from '@/lib/i18n/locales';

// Keep the legacy `guide` tab key for analytics/database compatibility while
// the user-facing tab is Network. All wallets now use the same production
// Network runtime; experimental version chains no longer own a separate path.
export function AppGuide({ locale }: { locale: Locale }) {
  const networkEnabled =
    process.env.NEXT_PUBLIC_NETWORK_CANVAS_ENABLED !== 'false';

  return networkEnabled ? (
    <AppNetworkHub locale={locale} />
  ) : (
    <AppNetworkComingSoon locale={locale} />
  );
}

export function InviteGuideContent({ locale }: { locale: Locale }) {
  const preview=useContext(PreviewV2);
  const t = GUIDE_COPY[locale];
  const flow = GUIDE_FLOW_COPY[locale];
  const eligibility = GUIDE_ELIGIBILITY_COPY[locale];
  const missionStep = GUIDE_MISSION_STEP_COPY[locale];
  const rewardStep = GUIDE_REWARD_STEP_COPY[locale];
  // The new rewards are claimed once per round, and only new users can start.
  const round = roundRewardCopy(locale);
  const roundReward = { title: round.guideTitle, description: round.guideBody };
  const steps = [
    {
      icon: 'share',
      title: t.inviteStepTitle,
      description: flow.inviteDescription,
    },
    { icon: 'flag', ...missionStep },
    { icon: 'gift', ...(preview ? roundReward : rewardStep) },
    { icon: 'friend', title: t.newTitle, description: eligibility.newDescription },
    ...(preview ? [] : [{
      icon: 'clock',
      title: t.returningTitle,
      description: eligibility.returningDescription,
    } as const]),
  ] as const;

  // The names are enough at a glance. The full rule opens on a tap.
  return (
    <section className="guidePage">
      <h2>{t.title}</h2>
      {steps.map((step, index) => (
        <div key={step.title}>
          {index === 3 ? <h3>{t.eligibilityTitle}</h3> : null}
          <details name="guide-step">
            <summary>
              <span className="guideIcon"><GameIcon name={step.icon} /></span>
              <strong>{step.title}</strong>
            </summary>
            <p>{step.description}</p>
          </details>
        </div>
      ))}

      <details name="guide-step">
        <summary>
          <span className="guideIcon"><GameIcon name="check" /></span>
          <strong>{FAIR_PLAY_COPY[locale][0]}</strong>
        </summary>
        <div className="guideRules"><FairPlayRules locale={locale} /></div>
      </details>

      <style jsx>{`
        .guidePage { width:min(100%,560px); margin:0 auto; }
        h2 { margin:0 0 12px; font-size:21px; line-height:1.3; letter-spacing:-.3px; text-align:center; text-wrap:balance; }
        h3 { margin:18px 0 4px; color:var(--gx-sub); font-size:14px; font-weight:700; }
        details { border-bottom:1px solid var(--gx-line); }
        summary { position:relative; min-height:74px; display:flex; align-items:center; gap:14px; padding-block:9px; padding-inline-end:26px; list-style:none; cursor:pointer; }
        summary::-webkit-details-marker { display:none; }
        summary::after { content:''; position:absolute; inset-inline-end:6px; width:8px; height:8px; border:solid var(--gx-gold-text); border-width:0 2px 2px 0; transform:translateY(-2px) rotate(45deg); }
        details[open] summary::after { transform:translateY(2px) rotate(225deg); }
        .guideIcon { flex:none; width:50px; height:50px; display:grid; place-items:center; border:1px solid var(--gx-line); border-radius:16px; color:var(--gx-gold-text); }
        strong { min-width:0; font-size:16px; font-weight:800; line-height:1.35; overflow-wrap:anywhere; }
        .guideRules { padding-block:4px 16px; }
        p { margin:0 0 16px; padding-inline-start:64px; color:var(--gx-sub); font-size:14px; line-height:1.55; overflow-wrap:anywhere; }
      `}</style>
    </section>
  );
}
