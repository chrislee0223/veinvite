'use client';

import { useEffect, useState } from 'react';

import { createLatestScreenRead, MEMBER_READ_TIMEOUT_MS } from '@/lib/memberScreenWaits';
import { fetchWithin } from '@/lib/fetchWithin';
import { GameIcon } from './GameUi';
import { activityCopy } from '@/lib/i18n/game/activityCopy';
import type { Locale } from '@/lib/i18n/locales';

type Activity = { done: number; required: number; rounds: number; met: boolean };
export type VoteActivityState = Activity | 'loading' | null;

function isActivity(value: unknown): value is Activity {
  const row = value as Partial<Activity> | null | undefined;
  return Boolean(row)
    && typeof row!.met === 'boolean'
    && [row!.done, row!.required, row!.rounds].every((number) => Number.isInteger(number))
    && row!.required! >= 1 && row!.required! <= 12;
}

/** Reads the friend's activity for the vote step, and again when they come back from an app. */
export function useVoteActivity(wallet: string | null, active: boolean): VoteActivityState {
  const [state, setState] = useState<{ wallet: string; activity: Activity | null } | null>(null);

  useEffect(() => {
    if (!active || !wallet) return;
    const reader = createLatestScreenRead();
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      void reader.run(async signal => {
        const response = await fetchWithin(MEMBER_READ_TIMEOUT_MS,
          `/api/invites/mine/activity?wallet=${encodeURIComponent(wallet)}`,
          { cache: 'no-store', signal },
        );
        const data = response.ok ? ((await response.json()) as { activity?: unknown }) : null;
        return isActivity(data?.activity) ? data.activity : null;
      }, activity => setState({ wallet, activity }),
      // A failed read hides the row; it must never look like 0.
      () => setState({ wallet, activity: null }));
    };
    load();
    document.addEventListener('visibilitychange', load);
    return () => {
      reader.cancel();
      document.removeEventListener('visibilitychange', load);
    };
  }, [active, wallet]);

  return active && wallet ? state?.wallet === wallet ? state.activity : 'loading' : null;
}

export const isActivityShort = (state: VoteActivityState) =>
  state !== null && state !== 'loading' && !state.met && state.done < state.required;

/** One bar per step. VeBetterDAO's own yes fills the row whatever the steps say. */
export function VoteActivity({ state, locale }: { state: VoteActivityState; locale: Locale }) {
  if (!state) return null;
  if (state === 'loading') return <div className="gx-activity" aria-hidden="true" />;
  const copy = activityCopy(locale, state.rounds);
  const done = state.met ? state.required : state.done;
  return (
    <div className="gx-activity" role="group" aria-label={copy.label}>
      <strong>
        <span>{copy.label}</span>
        {state.met ? <GameIcon name="check" size={20} weight={3} /> : <b dir="ltr">{done}/{state.required}</b>}
      </strong>
      <div aria-hidden="true">
        {Array.from({ length: state.required }, (_, index) => <i key={index} className={index < done ? 'on' : undefined} />)}
      </div>
      {isActivityShort(state) ? <p>{copy.short}<small>{copy.recent}</small></p> : null}
    </div>
  );
}
