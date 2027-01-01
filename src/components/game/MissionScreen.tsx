'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { AutoVoteOffer } from './AutoVote';
import { GameIcon, HowTo, StepMap, missionStates } from './GameUi';
import { VoteBallot, useBallot } from './VoteBallot';
import { ballotOnScreen } from '@/lib/memberScreenWaits';
import type { Ballot } from '@/lib/vebetter/ballot';
import { VoteActivity, isActivityShort, useVoteActivity } from './VoteActivity';
import { memberRecoveryCopy } from '@/lib/i18n/game/memberRecoveryCopy';
import { gameCopy } from '@/lib/i18n/game/gameCopy';
import { INVITEE_COPY } from '@/lib/i18n/inviteeCopy';
import { getLocaleDirection, type Locale } from '@/lib/i18n/locales';
import type { ProductAnalyticsMissionKey } from '@/lib/productAnalytics';

const HOW_TO_SEEN_KEY = 'veinvite-app-how-to-seen';

export type MissionLinks = {
  apps?: string;
  conversion?: string;
  vote?: string;
  /** The app list, for a friend whose activity is still too low to vote. */
  moreApps?: string;
};

/**
 * One task at a time. The caller decides which steps are finished and which
 * official page each open step leads to; a step without a link is not open.
 */
export function MissionScreen({
  locale,
  wallet,
  appsCompleted,
  appsRequired,
  conversionDone,
  voteDone,
  links,
  onOpen,
  onVoted,
  syncFailed = false,
  syncBusy = false,
  onRecheck,
}: {
  locale: Locale;
  wallet: string | null;
  appsCompleted: number;
  appsRequired: number;
  conversionDone: boolean;
  voteDone: boolean;
  links: MissionLinks;
  onOpen: (mission: ProductAnalyticsMissionKey) => void;
  /** The vote is on the chain; the caller reads the mission again. */
  onVoted?: () => void;
  syncFailed?: boolean;
  syncBusy?: boolean;
  onRecheck?: () => void;
}) {
  const t = INVITEE_COPY[locale];
  const copy = gameCopy(locale);
  const [howTo, setHowTo] = useState(false);
  const [voteDelayed, setVoteDelayed] = useState(false);
  const appsDone = appsCompleted >= appsRequired;
  const current = !appsDone ? 'apps' : !conversionDone ? 'swap' : !voteDone ? 'vote' : null;

  const activity = useVoteActivity(wallet, current === 'vote');
  const needsActivity = isActivityShort(activity) && Boolean(links.moreApps);

  const [held, setHeld] = useState<{ wallet: string; ballot: Ballot } | null>(null);
  const heldBallot = current === 'vote' && held?.wallet === wallet ? held.ballot : null;
  const { ballot: availableBallot, refresh: refreshBallot } = useBallot(
    wallet, current === 'vote' && (!!heldBallot || !isActivityShort(activity)),
  );
  const ballot = ballotOnScreen(availableBallot, heldBallot);
  useEffect(() => {
    setHeld(previous => current === 'vote' && previous?.wallet === wallet ? previous : null);
  }, [wallet, current]);

  const states = missionStates({
    appsDone,
    conversionDone,
    voteDone,
    conversionOpen: Boolean(links.conversion),
    voteOpen: Boolean(links.vote),
  });

  useEffect(() => {
    if (!howTo) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHowTo(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [howTo]);

  if (!current) {
    return (
      <>
        <section className="gx-card">
          <div className="gx-badge gx-pop"><GameIcon name="check" size={62} weight={2.6} /></div>
          <h1>{t.allMissionsComplete}</h1>
          <StepMap states={states} locale={locale} />
          <Link className="gx-btn" href="/">{copy.inviteToo}</Link>
        </section>
        <AutoVoteOffer wallet={wallet} locale={locale} />
      </>
    );
  }

  const openApps = (event: React.MouseEvent) => {
    let seen = true;
    try {
      seen = window.localStorage.getItem(HOW_TO_SEEN_KEY) === '1';
      window.localStorage.setItem(HOW_TO_SEEN_KEY, '1');
    } catch {
      // Without storage the steps would come back on every tap, so skip them.
    }
    if (!seen && appsCompleted === 0 && !howTo) {
      event.preventDefault();
      setHowTo(true);
      return;
    }
    onOpen('vebetter_apps');
  };

  const appsLink = (
    <a className="gx-btn" href={links.apps} onClick={openApps}>
      <GameIcon name="apps" size={22} />{copy.pick}
    </a>
  );
  const extraConversion = current === 'apps' && !conversionDone && links.conversion;
  const extraVote = current === 'apps' && conversionDone && !voteDone && links.vote;

  return (
    <>
      <StepMap states={states} locale={locale} />
      {current === 'apps' ? (
        <section className="gx-card">
          <h1>{t.appMission}</h1>
          <div className="gx-count" role="img" aria-label={`${appsCompleted}/${appsRequired}`}>
            {Array.from({ length: appsRequired }, (_, index) => (
              <i key={index} className={index < appsCompleted ? 'on' : undefined}>
                {index < appsCompleted ? <GameIcon name="check" size={24} weight={3} /> : index + 1}
              </i>
            ))}
          </div>
          <p>{copy.choose}</p>
          {appsLink}
        </section>
      ) : current === 'swap' ? (
        <section className="gx-card">
          <div className="gx-swap" aria-hidden="true">
            <b>B3TR</b><GameIcon name="swap" size={34} /><b>VOT3</b>
          </div>
          <h1>{t.conversionMission}</h1>
          <p>{copy.swapHint}</p>
          <a className="gx-btn" href={links.conversion}>{copy.swapGo}</a>
        </section>
      ) : wallet && ballot === 'loading' && activity !== null ? (
        <section className="gx-card" aria-busy="true"><div className="gx-spin" /></section>
      ) : wallet && ballot && ballot !== 'loading' ? (
        <section className="gx-card">
          <VoteBallot
            key={`${wallet}:${ballot.roundId}`}
            ballot={ballot}
            wallet={wallet}
            locale={locale}
            official={links.vote}
            onOpen={() => onOpen('governance_vote')}
            onVoted={() => onVoted?.()}
            onConfirmationDelayed={setVoteDelayed}
            refreshBallot={refreshBallot}
            onHold={value => setHeld(previous => value
              ? { wallet, ballot: value }
              : previous?.wallet === wallet ? null : previous)}
          />
        </section>
      ) : (
        <section className="gx-card">
          <div className="gx-badge"><GameIcon name="vote" size={52} /></div>
          <h1>{t.voteMission}</h1>
          <p>{copy.voteHint}</p>
          <VoteActivity state={activity} locale={locale} />
          <a className={needsActivity ? 'gx-btn quiet' : 'gx-btn'} href={links.vote} onClick={() => onOpen('governance_vote')}>
            {copy.voteGo}
          </a>
          {/* Below the vote button, so that nothing moves under a thumb when the number arrives. */}
          {needsActivity ? (
            <a className="gx-btn" href={links.moreApps} onClick={() => onOpen('vebetter_apps')}>
              <GameIcon name="apps" size={22} />{copy.pick}
            </a>
          ) : null}
        </section>
      )}
      {onRecheck && (syncFailed || voteDelayed) ? (
        <MemberRecoveryNotice locale={locale} failed={syncFailed} voteDelayed={voteDelayed} busy={syncBusy} onRecheck={onRecheck} />
      ) : null}
      {extraConversion ? (
        <a className="gx-extra" href={links.conversion}>
          <GameIcon name="swap" /><span>{t.conversionMission.replace('B3TR → VOT3', 'B3TR\u00a0→\u00a0VOT3')}</span>
        </a>
      ) : extraVote ? (
        <a className="gx-extra" href={links.vote} onClick={() => onOpen('governance_vote')}>
          <GameIcon name="vote" /><span>{t.voteMission}</span>
        </a>
      ) : null}
      {howTo ? (
        <div
          className="gx-back"
          onClick={(event) => {
            if (event.target === event.currentTarget) setHowTo(false);
          }}
        >
          <div className="gx-sheet" role="dialog" aria-modal="true" aria-labelledby="gx-how-to">
            <h2 id="gx-how-to">{copy.how}</h2>
            <HowTo
              steps={[
                ['apps', copy.stepPick],
                ['gift', copy.stepEarn],
                ['check', copy.stepBack],
              ]}
            />
            {appsLink}
          </div>
        </div>
      ) : null}
    </>
  );
}

/** One common check-only action even if both recovery notices apply. */
export function MemberRecoveryNotice({ locale, failed, voteDelayed, busy, onRecheck }: {
  locale: Locale; failed: boolean; voteDelayed: boolean; busy: boolean; onRecheck: () => void;
}) {
  const copy = memberRecoveryCopy(locale);
  return (
    <section className="gx-card" dir={getLocaleDirection(locale)}>
      {voteDelayed ? <p role="status">{copy.voteDelayed}</p> : null}
      {failed ? <p role="alert">{copy.progressFailed}</p> : null}
      <button type="button" className="gx-btn quiet" disabled={busy} onClick={onRecheck}>{copy.recheck}</button>
    </section>
  );
}
