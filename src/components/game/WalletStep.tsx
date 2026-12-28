'use client';

import { useEffect, useState } from 'react';

import { GameIcon, HowTo, StepMap } from './GameUi';
import { gameCopy } from '@/lib/i18n/game/gameCopy';
import type { Locale } from '@/lib/i18n/locales';

const START = ['now', 'later', 'later', 'later'] as const;
const VEWORLD_HOME = 'https://www.veworld.com/';
const VEWORLD_IOS = 'https://apps.apple.com/app/veworld/id6446854569';
const VEWORLD_ANDROID =
  'https://play.google.com/store/apps/details?id=org.vechain.veworld.app';

function veWorldInstallUrl(): string {
  const agent = window.navigator.userAgent;
  if (/iPhone|iPad|iPod/u.test(agent)) return VEWORLD_IOS;
  if (/Android/u.test(agent)) return VEWORLD_ANDROID;
  return VEWORLD_HOME;
}

/**
 * Asks once whether the friend already has a wallet. Someone who opened the
 * link inside VeWorld, or is already connected, is never asked.
 */
export function WalletStep({ locale, wallet, connectLabel, checkLabel, onConnect, onCheck }: {
  locale: Locale;
  /** Short address of the connected wallet, if there is one. */
  wallet: string | null;
  connectLabel: string;
  checkLabel: string;
  onConnect: () => void;
  onCheck: () => void;
}) {
  const copy = gameCopy(locale);
  const [insideWallet, setInsideWallet] = useState(false);
  const [needsWallet, setNeedsWallet] = useState(false);

  useEffect(() => {
    setInsideWallet('vechain' in window);
  }, []);

  const install = async () => {
    try {
      // Installing leaves this page, so the invitation travels in the clipboard.
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      // The friend can still reopen the message that carried the link.
    }
    window.location.assign(veWorldInstallUrl());
  };

  if (needsWallet && !wallet) {
    return (
      <>
        <StepMap states={START} locale={locale} />
        <section className="gx-card">
          <h1>{copy.makeWallet}</h1>
          <HowTo
            steps={[
              ['wallet', copy.install],
              ['check', copy.create],
              ['friend', copy.openLink],
            ]}
          />
          <button type="button" className="gx-btn" onClick={() => void install()}>
            <GameIcon name="copy" size={22} />{copy.copyInstall}
          </button>
          <button type="button" className="gx-btn quiet" onClick={onConnect}>
            {copy.haveWallet}
          </button>
        </section>
      </>
    );
  }

  const ask = !wallet && !insideWallet;
  return (
    <>
      <StepMap states={START} locale={locale} />
      <section className="gx-card">
        <div className="gx-badge"><GameIcon name="wallet" size={52} /></div>
        <h1>{ask ? copy.askWallet : wallet ?? connectLabel}</h1>
        <button
          type="button"
          className="gx-btn"
          onClick={wallet ? onCheck : onConnect}
        >
          {wallet ? checkLabel : ask ? copy.haveWallet : connectLabel}
        </button>
        {ask ? (
          <button
            type="button"
            className="gx-btn quiet"
            onClick={() => setNeedsWallet(true)}
          >
            {copy.firstTime}
          </button>
        ) : null}
      </section>
    </>
  );
}
