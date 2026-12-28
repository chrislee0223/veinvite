'use client';

import { useEffect, useState } from 'react';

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
  const [state, setState] = useState<VoteActivityState>('loading');

  useEffect(() => {
    if (!active || !wallet) return;
    const controller = new AbortController();
    const load = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const response = await fetch(
          `/api/invites/mine/activity?wallet=${encodeURIComponent(wallet)}`,
          { cache: 'no-store', signal: controller.signal },
        );
        const data = response.ok ? ((await response.json()) as { activity?: unknown }) : null;
        if (controller.signal.aborted) return;
        // A failed read hides the row; it must never look like 0.
        setState(isActivity(data?.activity) ? data.activity : null);
      } catch {
        if (!controller.signal.aborted) setState(null);
      }
    };
    void load();
    document.addEventListener('visibilitychange', load);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', load);
    };
  }, [active, wallet]);

  return active && wallet ? state : null;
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
