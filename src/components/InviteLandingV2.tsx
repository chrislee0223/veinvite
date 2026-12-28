'use client';

import { useContext } from 'react';

import { PreviewV2 } from './PreviewV2';
import { GameIcon, GameScreen, StepMap } from './game/GameUi';
import { gameCopy } from '@/lib/i18n/game/gameCopy';
import { INVITE_LANDING_COPY } from '@/lib/i18n/inviteLandingCopy';
import { newUsersOnlyCopy } from '@/lib/i18n/newUsersOnlyCopy';
import {
  type Locale,
  type SupportedLocale,
} from '@/lib/i18n/locales';

type DemoOutcome = 'success' | 'existing' | 'other' | 'review';

type InviteLandingV2Props = {
  locale: Locale;
  disabled?: boolean;
  demoMode?: boolean;
  demoOutcome: DemoOutcome;
  onLocaleChange: (locale: SupportedLocale) => void;
  onStart: () => void;
  onDemoOutcomeChange: (outcome: DemoOutcome) => void;
};

export function InviteLandingV2({
  locale,
  disabled = false,
  demoMode = false,
  demoOutcome,
  onLocaleChange,
  onStart,
  onDemoOutcomeChange,
}: InviteLandingV2Props) {
  const t = INVITE_LANDING_COPY[locale];
  const copy = gameCopy(locale);
  const newUsersOnly = useContext(PreviewV2);

  return (
    <GameScreen locale={locale} onLocaleChange={onLocaleChange}>
      <section className="gx-card">
        <div className="gx-badge"><GameIcon name="friend" size={54} /></div>
        <h1>{copy.invited}</h1>
        <p>{copy.tryApps}</p>
        <StepMap states={['now', 'later', 'later', 'later']} locale={locale} />
        <button
          type="button"
          className="gx-btn"
          onClick={onStart}
          disabled={disabled}
        >
          {t.start}
        </button>
      </section>
      <p className="gx-note">{newUsersOnly ? newUsersOnlyCopy(locale).reassurance : t.reassurance}</p>

      {demoMode ? (
        <label className="gx-extra">
          {t.demoResult}
          <select
            value={demoOutcome}
            onChange={(event) =>
              onDemoOutcomeChange(event.target.value as DemoOutcome)}
          >
            <option value="success">{t.demoSuccess}</option>
            <option value="existing">{t.demoExisting}</option>
            <option value="other">{t.demoOther}</option>
            <option value="review">{t.demoReview}</option>
          </select>
        </label>
      ) : null}

    </GameScreen>
  );
}
