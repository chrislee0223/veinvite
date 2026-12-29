'use client';

import { useSendTransaction } from '@vechain/vechain-kit';
import { useEffect, useRef, useState } from 'react';

import { GameIcon } from './GameUi';
import { voteCopy } from '@/lib/i18n/game/voteCopy';
import type { Locale } from '@/lib/i18n/locales';
import type { Ballot } from '@/lib/vebetter/ballot';
import { MAX_VOTE_APPS, buildVoteClause } from '@/lib/vebetter/voteClause';

const SEARCH_FROM = 8;

function isBallot(value: unknown): value is Ballot {
  const row = value as Partial<Ballot> | null | undefined;
  return Boolean(row)
    && /^0x[0-9a-fA-F]{40}$/.test(row!.contract ?? '')
    && Number.isInteger(row!.roundId)
    && /^[1-9]\d*$/.test(row!.powerWei ?? '')
    && Array.isArray(row!.apps) && row!.apps.length > 0
    && Array.isArray(row!.chosen);
}

/**
 * The ballot VeBetterDAO would accept from this wallet now. 'loading' until the first answer and
 * null when there is none, so that the step falls back to VeBetterDAO's own page.
 */
export function useBallot(wallet: string | null, active: boolean): Ballot | 'loading' | null {
  const [state, setState] = useState<{ wallet: string; ballot: Ballot | null } | null>(null);

  useEffect(() => {
    if (!active || !wallet) return;
    const controller = new AbortController();
    const load = async () => {
      if (document.visibilityState === 'hidden') return;
      let ballot: Ballot | null = null;
      try {
        const response = await fetch(
          `/api/invites/mine/ballot?wallet=${encodeURIComponent(wallet)}`,
          { cache: 'no-store', signal: controller.signal },
        );
        const data = response.ok ? ((await response.json()) as { ballot?: unknown }) : null;
        if (isBallot(data?.ballot)) ballot = data.ballot;
      } catch {
        // The official page stays available.
      }
      if (controller.signal.aborted) return;
      // Coming back from the wallet reads again; the ballot on screen must survive that.
      setState((known) => ballot === null && known?.wallet === wallet && known.ballot ? known : { wallet, ballot });
    };
    void load();
    document.addEventListener('visibilitychange', load);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', load);
    };
  }, [active, wallet]);

  if (!active || !wallet) return null;
  return state?.wallet === wallet ? state.ballot : 'loading';
}

/** Voting without leaving the app. Nothing is sent before the friend approves it in the wallet. */
export function VoteBallot({ ballot, wallet, locale, official, onOpen, onVoted }: {
  ballot: Ballot;
  wallet: string;
  locale: Locale;
  official?: string;
  onOpen: () => void;
  onVoted: () => void;
}) {
  const copy = voteCopy(locale);
  const [chosen, setChosen] = useState<string[]>(ballot.chosen);
  const [search, setSearch] = useState('');
  const [step, setStep] = useState<'choose' | 'sign' | 'sent' | 'failed'>('choose');
  const listRef = useRef<HTMLUListElement>(null);

  const transaction = useSendTransaction({
    signerAccountAddress: wallet,
    onTxConfirmed: () => {
      setStep('sent');
      onVoted();
    },
    onTxFailedOrCancelled: () => setStep('failed'),
  });

  const names = chosen.map((id) => ballot.apps.find((app) => app.id === id)?.name ?? '').filter(Boolean);
  const wanted = search.trim().toLocaleLowerCase();
  const shown = wanted ? ballot.apps.filter(({ name }) => name.toLocaleLowerCase().includes(wanted)) : ballot.apps;
  const busy = step === 'sign' || step === 'sent';

  const toggle = (id: string) => {
    setStep('choose');
    setChosen((known) => known.includes(id)
      ? known.filter((other) => other !== id)
      : known.length < MAX_VOTE_APPS ? [...known, id] : known);
  };

  const vote = async () => {
    if (busy || names.length < 1) return;
    onOpen();
    setStep('sign');
    try {
      transaction.resetStatus();
      await transaction.sendTransaction([buildVoteClause({
        to: ballot.contract,
        roundId: ballot.roundId,
        appIds: chosen,
        powerWei: ballot.powerWei,
      })]);
    } catch {
      setStep('failed');
    }
  };

  if (step === 'sent') {
    return (
      <div role="status">
        <div className="gx-spin" />
        <h1>{copy.checking}</h1>
      </div>
    );
  }

  return (
    <div className="gx-ballot">
      <h1 id="gx-ballot-title">{copy.title}</h1>
      <p>{copy.any}</p>
      {ballot.apps.length > SEARCH_FROM ? (
        <input
          type="search"
          value={search}
          placeholder={copy.find}
          aria-label={copy.find}
          autoComplete="off"
          onChange={(event) => {
            setSearch(event.target.value);
            listRef.current?.scrollTo({ top: 0 });
          }}
        />
      ) : null}
      <ul ref={listRef} aria-labelledby="gx-ballot-title">
        {shown.map(({ id, name }) => {
          const on = chosen.includes(id);
          return (
            <li key={id}>
              <label className={on ? 'on' : undefined}>
                <input type="checkbox" checked={on} disabled={busy} onChange={() => toggle(id)} />
                <bdi>{name}</bdi>
                <i aria-hidden="true">{on ? <GameIcon name="check" size={17} weight={3.4} /> : null}</i>
              </label>
            </li>
          );
        })}
      </ul>
      <button type="button" className="gx-btn" disabled={busy || names.length < 1} onClick={() => void vote()}>
        {step === 'sign' ? copy.sign : <><GameIcon name="vote" size={22} />{copy.voteFor(names.length ? names : [ballot.apps[0].name])}</>}
      </button>
      {step === 'failed' ? <p className="gx-ballot-failed" role="alert">{copy.failed}</p> : null}
      {official ? <a className="gx-ballot-official" href={official} onClick={onOpen}>{copy.official}</a> : null}
    </div>
  );
}
