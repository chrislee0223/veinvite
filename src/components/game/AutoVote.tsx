'use client';

import { useSendTransaction } from '@vechain/vechain-kit';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { AppPicker } from './AppPicker';
import { GameIcon } from './GameUi';
import { autoVoteCopy } from '@/lib/i18n/game/autoVoteCopy';
import { voteCopy } from '@/lib/i18n/game/voteCopy';
import type { Locale } from '@/lib/i18n/locales';
import type { AutoVote } from '@/lib/vebetter/autoVote';
import { buildAutoVoteToggleClause, buildPreferencesClause } from '@/lib/vebetter/voteClause';

const DECLINED_KEY = 'veinvite-auto-vote-declined';

function isAutoVote(value: unknown): value is AutoVote {
  const row = value as Partial<AutoVote> | null | undefined;
  return Boolean(row)
    && /^0x[0-9a-fA-F]{40}$/.test(row!.contract ?? '')
    && typeof row!.enabled === 'boolean'
    && typeof row!.feePercent === 'number'
    && Array.isArray(row!.apps) && row!.apps.length > 0
    && Array.isArray(row!.chosen);
}

/** Null until known, and for a wallet that cannot use automatic voting: nothing is shown then. */
function useAutoVote(wallet: string | null) {
  const [known, setKnown] = useState<{ wallet: string; value: AutoVote } | null>(null);
  const set = useCallback((value: AutoVote) => {
    if (wallet) setKnown({ wallet, value });
  }, [wallet]);

  useEffect(() => {
    if (!wallet) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(
          `/api/auto-vote?wallet=${encodeURIComponent(wallet)}`,
          { cache: 'no-store', signal: controller.signal },
        );
        const data = response.ok ? ((await response.json()) as { autoVote?: unknown }) : null;
        if (!controller.signal.aborted && isAutoVote(data?.autoVote)) setKnown({ wallet, value: data.autoVote });
      } catch {
        // Optional: voting by hand never depends on it.
      }
    })();
    return () => controller.abort();
  }, [wallet]);

  return { autoVote: known && known.wallet === wallet ? known.value : null, set };
}

const sameApps = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** Everything a person must know before turning it on, on one sheet, and the way to turn it off. */
function AutoVoteSheet({ autoVote, wallet, locale, onChanged, onClose, onDecline }: {
  autoVote: AutoVote;
  wallet: string;
  locale: Locale;
  onChanged: (value: AutoVote) => void;
  onClose: () => void;
  onDecline?: () => void;
}) {
  const t = autoVoteCopy(locale);
  const vote = voteCopy(locale);
  const { enabled, contract } = autoVote;
  const [chosen, setChosen] = useState(autoVote.chosen);
  const [picking, setPicking] = useState(autoVote.chosen.length < 1);
  const [work, setWork] = useState<'on' | 'off' | 'save' | null>(null);
  const [failed, setFailed] = useState(false);
  const names = chosen.map((id) => autoVote.apps.find((app) => app.id === id)?.name).filter(Boolean);

  const transaction = useSendTransaction({
    signerAccountAddress: wallet,
    onTxConfirmed: () => {
      onChanged({ ...autoVote, chosen: work === 'off' ? autoVote.chosen : chosen, enabled: work !== 'off' });
      onClose();
    },
    onTxFailedOrCancelled: () => {
      setWork(null);
      setFailed(true);
    },
  });

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !work) onClose();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose, work]);

  const send = async (kind: 'on' | 'off' | 'save') => {
    if (work) return;
    setFailed(false);
    setWork(kind);
    try {
      transaction.resetStatus();
      await transaction.sendTransaction([
        ...(kind === 'off' ? [] : [buildPreferencesClause(contract, chosen)]),
        ...(kind === 'save' ? [] : [buildAutoVoteToggleClause(contract, wallet)]),
      ]);
    } catch {
      setWork(null);
      setFailed(true);
    }
  };

  const main = enabled ? 'save' : 'on';
  const canSend = chosen.length > 0 && (!enabled || !sameApps(chosen, autoVote.chosen));

  // On the page body: an animated card around it would otherwise count as its screen.
  return createPortal(
    <div
      className="gx-back"
      onClick={(event) => {
        if (event.target === event.currentTarget && !work) onClose();
      }}
    >
      <div className="gx-sheet gx-auto" role="dialog" aria-modal="true" aria-labelledby="gx-auto-title">
        <h2 id="gx-auto-title">{enabled ? t.name : t.title}</h2>
        {picking ? (
          <AppPicker
            apps={autoVote.apps}
            chosen={chosen}
            disabled={work !== null}
            find={vote.find}
            labelledBy="gx-auto-title"
            onChange={setChosen}
          />
        ) : (
          <button type="button" className="gx-auto-apps" onClick={() => setPicking(true)}>
            <bdi><small>{t.voteFor}</small>{names.join(', ')}</bdi><span>{t.change}</span>
          </button>
        )}
        {enabled && !picking ? null : (
          <button type="button" className="gx-btn" disabled={work !== null || !canSend} onClick={() => void send(main)}>
            {work === main ? vote.sign : enabled ? t.save : t.turnOn}
          </button>
        )}
        {enabled ? (
          <button type="button" className="gx-btn quiet" disabled={work !== null} onClick={() => void send('off')}>
            {work === 'off' ? vote.sign : t.turnOff}
          </button>
        ) : (
          <button type="button" className="gx-btn quiet" disabled={work !== null} onClick={onDecline ?? onClose}>{t.no}</button>
        )}
        <details
          className="gx-auto-notes"
          open={enabled || undefined}
          onToggle={(event) => event.currentTarget.open && event.currentTarget.scrollIntoView({ block: 'end' })}
        >
          <summary>{t.details} <i aria-hidden="true">⌄</i></summary>
          <ul>
            <li>{t.fee(autoVote.feePercent)}</li>
            <li>{t.noManual}</li>
            <li>{t.inactive}</li>
            <li>{t.anyTime} ({t.applies})</li>
          </ul>
        </details>
        {failed ? <p className="gx-ballot-failed" role="alert">{t.failed}</p> : null}
      </div>
    </div>,
    document.body,
  );
}

/** Asked once, below the finished mission. "No" is remembered on this phone. */
export function AutoVoteOffer({ wallet, locale }: { wallet: string | null; locale: Locale }) {
  const { autoVote, set } = useAutoVote(wallet);
  const [open, setOpen] = useState(false);
  const [declined, setDeclined] = useState(true);
  const t = autoVoteCopy(locale);

  useEffect(() => {
    try {
      setDeclined(window.localStorage.getItem(DECLINED_KEY) === '1');
    } catch {
      setDeclined(false);
    }
  }, []);

  if (!wallet || !autoVote || autoVote.enabled || declined) return null;
  return (
    <>
      <section className="gx-card gx-auto-offer">
        <h2>{t.ask}</h2>
        <p>{t.why}</p>
        <button type="button" className="gx-btn quiet" onClick={() => setOpen(true)}>{t.how}</button>
      </section>
      {open ? (
        <AutoVoteSheet
          autoVote={autoVote}
          wallet={wallet}
          locale={locale}
          onChanged={set}
          onClose={() => setOpen(false)}
          onDecline={() => {
            setOpen(false);
            setDeclined(true);
            try {
              window.localStorage.setItem(DECLINED_KEY, '1');
            } catch {
              // Without storage it is asked again next time.
            }
          }}
        />
      ) : null}
    </>
  );
}

/** The switch in Settings, for wallets that use automatic voting or can start it now. */
export function AutoVoteSetting({ wallet, locale }: { wallet: string | null; locale: Locale }) {
  const { autoVote, set } = useAutoVote(wallet);
  const [open, setOpen] = useState(false);
  const t = autoVoteCopy(locale);

  if (!wallet || !autoVote) return null;
  const names = autoVote.chosen.map((id) => autoVote.apps.find((app) => app.id === id)?.name).filter(Boolean);
  return (
    <>
      <button type="button" className="gx-auto-setting" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span><strong>{t.name}</strong>{autoVote.enabled ? <small><bdi>{names.join(', ')}</bdi></small> : null}</span>
        <i className={autoVote.enabled ? 'on' : undefined} aria-hidden="true">
          {autoVote.enabled ? <GameIcon name="check" size={16} weight={3.4} /> : '›'}
        </i>
      </button>
      {open ? (
        <AutoVoteSheet autoVote={autoVote} wallet={wallet} locale={locale} onChanged={set} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
