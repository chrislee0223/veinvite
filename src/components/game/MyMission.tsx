'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { StepMap, missionStates } from './GameUi';
import { peekOwnPanel, takeOwnPanel } from '@/lib/homeOwnPanels';
import { gameCopy } from '@/lib/i18n/game/gameCopy';
import type { Locale } from '@/lib/i18n/locales';

type Mission = {
  code: string;
  appsCompleted: number;
  conversionDone: boolean;
  voteDone: boolean;
};

type Answer = { mission?: Mission | null };

// Kept while the app is open, so that the card does not vanish and push Home around with each visit.
let kept: { wallet: string; mission: Mission | null } | null = null;

/**
 * The way back to a friend's own unfinished mission. Shows nothing when there
 * is none or it cannot be read, so Home itself never waits for it.
 */
export function MyMission({ wallet, locale }: { wallet: string; locale: Locale }) {
  const [mission, setMission] = useState<Mission | null>(() =>
    peekOwnPanel<Answer>('mission', wallet)?.mission ??
      (kept?.wallet === wallet ? kept.mission : null));
  const copy = gameCopy(locale);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        let data = await takeOwnPanel<Answer>('mission', wallet);
        if (!data) {
          const response = await fetch(
            `/api/invites/mine?wallet=${encodeURIComponent(wallet)}`,
            { cache: 'no-store', signal: controller.signal },
          );
          if (!response.ok) return;
          data = (await response.json()) as Answer;
        }
        if (controller.signal.aborted) return;
        kept = { wallet, mission: data.mission ?? null };
        setMission(kept.mission);
      } catch {
        // Optional shortcut: the invite link still opens the mission.
      }
    })();
    return () => controller.abort();
  }, [wallet]);

  if (!mission) return null;

  return (
    <section className="gx-card gx-mine" aria-labelledby="gx-my-mission">
      <h2 id="gx-my-mission">{copy.myMission}</h2>
      <StepMap
        states={missionStates({
          appsDone: mission.appsCompleted >= 3,
          conversionDone: mission.conversionDone,
          voteDone: mission.voteDone,
          conversionOpen: mission.appsCompleted >= 1,
          voteOpen: mission.conversionDone,
        })}
        locale={locale}
      />
      <Link className="gx-btn quiet" href={`/i/${mission.code}`}>{copy.resume}</Link>
    </section>
  );
}
