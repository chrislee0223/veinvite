'use client';

import { useSendTransaction } from '@vechain/vechain-kit';
import { useCallback, useEffect, useRef, useState } from 'react';

import { AppPicker } from './AppPicker';
import { GameIcon } from './GameUi';
import { ballotAfterRead, ballotForSubmission, createLatestScreenRead, readBallotAnswer } from '@/lib/memberScreenWaits';
import type { BallotAnswer } from '@/lib/memberScreenWaits';
import { createVoteSubmissionGate } from '@/lib/memberScreenRecovery';
import { voteCopy } from '@/lib/i18n/game/voteCopy';
import type { Locale } from '@/lib/i18n/locales';
import type { Ballot } from '@/lib/vebetter/ballot';
import { buildVoteClause } from '@/lib/vebetter/voteClause';

/**
 * The last authoritative ballot, with failures kept distinct from an explicit empty answer.
 * The caller separately pins a ballot while its own wallet transaction is active.
 */
export function useBallot(wallet: string | null, active: boolean) {
  const [state, setState] = useState<{ wallet: string; ballot: Ballot | null } | null>(null);
  const reader = useRef(createLatestScreenRead());
  const refresh = useCallback(async () => {
    if (!active || !wallet) return undefined;
    return reader.current.run(
      signal => readBallotAnswer(wallet, signal),
      answer => setState(known => ({
        wallet, ballot: ballotAfterRead(known?.wallet === wallet ? known.ballot : null, answer),
      })),
    );
  }, [active, wallet]);

  useEffect(() => {
    if (!active || !wallet) return;
    const load = () => { if (document.visibilityState === 'visible') void refresh(); };
    load();
    document.addEventListener('visibilitychange', load);
    return () => {
      reader.current.cancel();
      document.removeEventListener('visibilitychange', load);
    };
  }, [active, wallet, refresh]);

  const ballot: Ballot | 'loading' | null = !active || !wallet ? null : state?.wallet === wallet ? state.ballot : 'loading';
  return { ballot, refresh };
}

/** Voting without leaving the app. Nothing is sent before the friend approves it in the wallet. */
export function VoteBallot({ ballot, wallet, locale, official, onOpen, onVoted, onConfirmationDelayed, onHold, refreshBallot }: {
  ballot: Ballot;
  wallet: string;
  locale: Locale;
  official?: string;
  onOpen: () => void;
  onVoted: () => void;
  onConfirmationDelayed?: (delayed: boolean) => void;
  onHold: (ballot: Ballot | null) => void;
  refreshBallot: () => Promise<BallotAnswer | undefined>;
}) {
  const copy = voteCopy(locale);
  const [chosen, setChosen] = useState<string[]>(ballot.chosen);
  const [step, setStep] = useState<'choose' | 'checking' | 'sign' | 'sent' | 'failed'>('choose');

  const submission = useRef(createVoteSubmissionGate());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const failed = () => {
    if (!mounted.current) return;
    submission.current.failed();
    setStep('failed');
    onHold(null);
  };

  const transaction = useSendTransaction({
    signerAccountAddress: wallet,
    onTxConfirmed: () => {
      if (!mounted.current) return;
      setStep('sent');
      onVoted();
    },
    onTxFailedOrCancelled: failed,
  });

  const names = chosen.map((id) => ballot.apps.find((app) => app.id === id)?.name ?? '').filter(Boolean);
  const busy = step === 'checking' || step === 'sign' || step === 'sent';

  const vote = async () => {
    if (busy || names.length < 1 || !submission.current.begin()) return;
    onHold(ballot);
    setStep('checking');
    try {
      const fresh = ballotForSubmission(ballot, await refreshBallot(), chosen);
      if (!mounted.current) return;
      if (!fresh) { failed(); return; }
      onOpen();
      setStep('sign');
      transaction.resetStatus();
      await transaction.sendTransaction([buildVoteClause({
        to: fresh.contract,
        roundId: fresh.roundId,
        appIds: chosen,
        powerWei: fresh.powerWei,
      })]);
    } catch {
      if (mounted.current) failed();
    }
  };

  if (step === 'sent') {
    return (
      <VoteConfirmation locale={locale} onConfirmationDelayed={onConfirmationDelayed} />
    );
  }

  return (
    <div className="gx-ballot">
      <h1 id="gx-ballot-title">{copy.title}</h1>
      <p>{copy.any}</p>
      <AppPicker
        apps={ballot.apps}
        chosen={chosen}
        disabled={busy}
        find={copy.find}
        labelledBy="gx-ballot-title"
        onChange={(next) => {
          setStep('choose');
          setChosen(next);
        }}
      />
      <button type="button" className="gx-btn" disabled={busy || names.length < 1} onClick={() => void vote()}>
        {step === 'sign' ? copy.sign : <><GameIcon name="vote" size={22} />{copy.voteFor(names.length ? names : [ballot.apps[0].name])}</>}
      </button>
      {step === 'failed' ? <p className="gx-ballot-failed" role="alert">{copy.failed}</p> : null}
      {official ? <a className="gx-ballot-official" href={official} onClick={onOpen}>{copy.official}</a> : null}
    </div>
  );
}

export function VoteConfirmation({ locale, onConfirmationDelayed }: { locale: Locale; onConfirmationDelayed?: (delayed: boolean) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onConfirmationDelayed?.(true), 20_000);
    return () => {
      window.clearTimeout(timer);
      onConfirmationDelayed?.(false);
    };
  }, [onConfirmationDelayed]);
  return (
    <div role="status">
      <div className="gx-spin" />
      <h1>{voteCopy(locale).checking}</h1>
    </div>
  );
}
