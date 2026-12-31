'use client';

import { useEffect, useState } from 'react';

import { ShareTextCopyButton } from '@/components/ShareTextCopyButton';
import { xIntentText } from '@/lib/rewards/xIntentText';
import { Brand } from '@/components/Brand';
import { GameIcon } from '@/components/game/GameUi';
import {
  getLocaleDirection, getLocaleTypography, isLocale, LANGUAGE_STORAGE_KEY, resolveBrowserLocale, type SupportedLocale,
} from '@/lib/i18n/locales';
import { REWARD_X_PROMOTION_AUTO_COPY } from '@/lib/i18n/rewardXPromotionAutoCopy';
import { REWARD_X_PROMOTION_OAUTH_FEEDBACK_COPY } from '@/lib/i18n/rewardXPromotionOAuthFeedbackCopy';
import { X_BROWSER_CONNECT_COPY } from '@/lib/i18n/xBrowserConnectCopy';
import { rewardReceiptShareLabel } from '@/lib/rewards/rewardReceiptShare';

function readLocale(): SupportedLocale {
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLocale(saved)) return saved;
  } catch {
    // A strict browser keeps nothing: its own language is used.
  }
  return resolveBrowserLocale(window.navigator.languages, 'en');
}

/** Opened in the usual browser with a link copied in the app: connect X, then share. */
export function XConnectPage({ state, wallet, startUrl, intentUrl, shareDeadline, problem, locale: fixed }: {
  state: 'ready' | 'connected' | 'expired';
  wallet?: string;
  startUrl?: string;
  intentUrl?: string | null;
  shareDeadline?: string | null;
  problem?: string | null;
  locale?: SupportedLocale;
}) {
  const [locale, setLocale] = useState<SupportedLocale | null>(fixed ?? null);
  useEffect(() => {
    const next = fixed ?? readLocale();
    setLocale(next);
    document.documentElement.lang = next;
    document.documentElement.dir = getLocaleDirection(next);
    document.documentElement.dataset.localeTypography = getLocaleTypography(next);
  }, [fixed]);

  // The language is known only in the browser. Showing English first would flash.
  const shown = locale ?? 'en';
  const t = X_BROWSER_CONNECT_COPY[shown];
  const x = REWARD_X_PROMOTION_AUTO_COPY[shown];
  const failure = REWARD_X_PROMOTION_OAUTH_FEEDBACK_COPY[shown];
  return (
    <main className="gx" lang={shown} dir={getLocaleDirection(shown)} data-x-connect={state}
      style={locale ? undefined : { visibility: 'hidden' }}>
      <div className="gx-top"><Brand /></div>
      <section className="gx-card">
        <span className="gx-badge" aria-hidden="true">
          <GameIcon name={state === 'connected' ? 'check' : state === 'expired' ? 'clock' : 'share'} size={46} />
        </span>
        {state === 'expired' ? <h2>{t.expired}</h2> : state === 'connected' ? <>
          <h1>{t.done}</h1>
          <p>{intentUrl ? x.autoOpenBody : t.back}</p>
          {intentUrl && <>
            <a className="gx-btn" href={intentUrl} rel="noopener noreferrer">{rewardReceiptShareLabel(shown)}</a>
            <ShareTextCopyButton text={xIntentText(intentUrl)} locale={shown} deadline={shareDeadline}/>
          </>}
        </> : <>
          <h1>{x.connectX}</h1>
          {problem && <p role="alert">{problem === 'conflict' ? failure.conflict : failure.failed}</p>}
          <p><b dir="ltr">{wallet}</b></p>
          <p>{t.own}</p>
          <a className="gx-btn" href={startUrl}>{x.connectX}</a>
        </>}
      </section>
    </main>
  );
}
