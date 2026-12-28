'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { StepMap, missionStates } from './GameUi';
import { gameCopy } from '@/lib/i18n/game/gameCopy';
import type { Locale } from '@/lib/i18n/locales';

type Mission = {
  code: string;
  appsCompleted: number;
  conversionDone: boolean;
  voteDone: boolean;
};

/**
 * The way back to a friend's own unfinished mission. Shows nothing when there
 * is none or it cannot be read, so Home itself never waits for it.
 */
export function MyMission({ wallet, locale }: { wallet: string; locale: Locale }) {
  const [mission, setMission] = useState<Mission | null>(null);
  const copy = gameCopy(locale);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(
          `/api/invites/mine?wallet=${encodeURIComponent(wallet)}`,
          { cache: 'no-store', signal: controller.signal },
        );
        if (!response.ok) return;
        const data = (await response.json()) as { mission?: Mission | null };
        if (!controller.signal.aborted) setMission(data.mission ?? null);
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
