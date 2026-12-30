'use client';

import type { ReactNode } from 'react';

import { Brand } from '@/components/Brand';
import { firstScreenCopy } from '@/lib/i18n/game/firstScreenCopy';
import { gameCopy } from '@/lib/i18n/game/gameCopy';
import { INVITE_LANDING_COPY } from '@/lib/i18n/inviteLandingCopy';
import {
  LANGUAGE_OPTIONS,
  type Locale,
  type SupportedLocale,
} from '@/lib/i18n/locales';

const ICONS = {
  wallet: <><rect x="3" y="6" width="18" height="14" rx="3" /><path d="M3 10h18M15 15h2.5" /></>,
  apps: <><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><path d="M16.5 14v5M14 16.5h5" /></>,
  swap: <path d="M5 9h13l-3.5-3.5M19 15H6l3.500 3.500" />,
  vote: <path d="M4 13v6h16v-6M8 11l3 3 5.500-7" />,
  check: <path d="M5 12.500l4.500 4.500L19 7.500" />,
  friend: <><circle cx="9" cy="8" r="3.500" /><path d="M3 19c.6-3.600 3-5.500 6-5.500s5.400 1.900 6 5.500M18.500 7v6M15.500 10h6" /></>,
  gift: <><rect x="4" y="11" width="16" height="9" rx="2" /><path d="M3 7.500h18V11H3zM12 7.500V20M12 7.500C10 3 5.500 3.500 7 7.500M12 7.500c2-4.500 6.500-4 5 0" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="3" /><path d="M16 8V7a3 3 0 0 0-3-3H7a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h1" /></>,
  clock: <><circle cx="12" cy="12" r="8.500" /><path d="M12 7v5l3.500 2" /></>,
  share: <><path d="M12 15V4M8 7.500L12 4l4 3.500" /><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  flag: <path d="M6 21V4M6 5h11l-2.500 4L17 13H6" />,
  network: <><circle cx="12" cy="5.500" r="2.500" /><circle cx="6" cy="17.500" r="2.500" /><circle cx="18" cy="17.500" r="2.500" /><path d="M10.900 7.800L7.100 15.200M13.100 7.800l3.800 7.400M8.500 17.500h7" /></>,
  trophy: <><path d="M7 4h10v5a5 5 0 0 1-10 0zM12 14v4M8 20.500h8" /><path d="M7 6H4a3.500 3.500 0 0 0 3.500 4.500M17 6h3a3.500 3.500 0 0 1-3.500 4.500" /></>,
  cross: <path d="M7 7l10 10M17 7L7 17" />,
} as const;

export type GameIconName = keyof typeof ICONS;

export function GameIcon({ name, size = 26, weight = 2 }: {
  name: GameIconName;
  size?: number;
  weight?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICONS[name]}
    </svg>
  );
}

export type StepState = 'done' | 'now' | 'open' | 'later';
export type StepStates = readonly [StepState, StepState, StepState, StepState];

/** Where a friend stands: the first unfinished step is the one to do now. */
export function missionStates({ appsDone, conversionDone, voteDone, conversionOpen, voteOpen }: {
  appsDone: boolean;
  conversionDone: boolean;
  voteDone: boolean;
  conversionOpen: boolean;
  voteOpen: boolean;
}): StepStates {
  const swapNow = appsDone && !conversionDone;
  const voteNow = appsDone && conversionDone && !voteDone;
  return [
    'done',
    appsDone ? 'done' : 'now',
    conversionDone ? 'done' : swapNow ? 'now' : conversionOpen ? 'open' : 'later',
    voteDone ? 'done' : voteNow ? 'now' : voteOpen ? 'open' : 'later',
  ];
}

/** The four mission steps. Done, now and later differ by shape, not only by colour. */
export function StepMap({ states, locale }: { states: StepStates; locale: Locale }) {
  const copy = gameCopy(locale);
  const steps = [
    ['wallet', copy.wallet],
    ['apps', copy.apps],
    ['swap', copy.swap],
    ['vote', copy.vote],
  ] as const;

  return (
    <ol className="gx-map">
      {steps.map(([icon, label], index) => {
        const state = states[index];
        return (
          <li
            key={icon}
            className={state}
            aria-current={state === 'now' ? 'step' : undefined}
          >
            <span className="gx-tile">
              <GameIcon name={icon} />
              {state === 'done' ? (
                <span className="gx-tick"><GameIcon name="check" size={14} weight={3.5} /></span>
              ) : null}
            </span>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

export function HowTo({ steps }: {
  steps: ReadonlyArray<readonly [GameIconName, string]>;
}) {
  return (
    <ol className="gx-steps">
      {steps.map(([icon, text], index) => (
        <li key={text}>
          <span><GameIcon name={icon} /></span>
          <span>{index + 1}. {text}</span>
        </li>
      ))}
    </ol>
  );
}

export function GameScreen({ children, locale, onLocaleChange }: {
  children: ReactNode;
  locale: Locale;
  onLocaleChange: (locale: SupportedLocale) => void;
}) {
  return (
    <main className="gx inviteStepMotion">
      <header className="gx-top">
        <Brand />
        <label>
          <select
            className="languageSelect"
            aria-label={INVITE_LANDING_COPY[locale].languageAria}
            value={locale}
            onChange={(event) =>
              onLocaleChange(event.target.value as SupportedLocale)}
          >
            {LANGUAGE_OPTIONS.map((option) => (
              <option key={option.locale} value={option.locale}>
                {option.nativeName}
              </option>
            ))}
          </select>
        </label>
      </header>
      {children}
    </main>
  );
}

/** Why inviting pays off again and again, for someone who has not started. */
export function InviteSteps({ locale }: { locale: Locale }) {
  const [, earn, own, week] = firstScreenCopy(locale);
  return (
    <>
      <ol className="gx-weeks">
        <li><span className="gx-tile"><GameIcon name="friend" /></span>{gameCopy(locale).doInvite}</li>
        {[1, 2, 3].map((n) => (
          <li key={n}><span className="gx-coin" dir="ltr">B3TR</span>{week.replace('{n}', String(n))}</li>
        ))}
      </ol>
      <p className="gx-why"><span>{earn}</span> <span>{own}</span></p>
    </>
  );
}
