'use client';

import { useState } from 'react';
import { GameScreen, StepMap } from '@/components/game/GameUi';
import { VoteConfirmation } from '@/components/game/VoteBallot';
import { MemberRecoveryNotice } from '@/components/game/MissionScreen';
import type { SupportedLocale } from '@/lib/i18n/locales';

/** Render the actual post-confirmation components without creating a wallet transaction. */
export function QaVoteRecovery({ locale }: { locale: SupportedLocale }) {
  const [delayed, setDelayed] = useState(false);
  const [checks, setChecks] = useState(0);
  return (
    <GameScreen locale={locale} onLocaleChange={() => {}}>
      <StepMap states={['done', 'done', 'done', 'now']} locale={locale} />
      <section className="gx-card"><VoteConfirmation locale={locale} onConfirmationDelayed={setDelayed} /></section>
      {delayed ? <MemberRecoveryNotice locale={locale} voteDelayed failed={false} busy={false} onRecheck={() => setChecks(n => n + 1)} /> : null}
      <output hidden data-qa-checks={checks} />
    </GameScreen>
  );
}
