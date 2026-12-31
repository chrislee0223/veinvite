'use client';

import { useState } from 'react';

import type { SupportedLocale } from '@/lib/i18n/locales';
import { REWARD_X_PROMOTION_OAUTH_FEEDBACK_COPY } from '@/lib/i18n/rewardXPromotionOAuthFeedbackCopy';
import { X_BROWSER_CONNECT_COPY } from '@/lib/i18n/xBrowserConnectCopy';

async function readLink(reference: string): Promise<string> {
  const response = await fetch('/api/rewards/x-promotion/x-connect/link', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference }), signal: AbortSignal.timeout(12_000),
  });
  const body = await response.json() as { url?: unknown };
  if (!response.ok || typeof body.url !== 'string') throw new Error('UNAVAILABLE');
  return body.url;
}

async function copyLink(link: Promise<string>) {
  // Apple browsers allow a copy only straight from the press, so the pending link itself is handed over.
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': link.then(url => new Blob([url], { type: 'text/plain' })),
      })]);
      return;
    } catch {
      // Some browsers know only plain text.
    }
  }
  await navigator.clipboard.writeText(await link);
}

/** A second way to connect X: inside a wallet app X asks for a new login, in the usual browser it often does not. */
export function XBrowserConnect({ reference, locale, className }: {
  reference: string; locale: SupportedLocale; className?: string;
}) {
  const t = X_BROWSER_CONNECT_COPY[locale];
  const [state, setState] = useState<'idle' | 'busy' | 'copied' | 'shown' | 'failed'>('idle');
  const [url, setUrl] = useState('');
  async function run() {
    if (state === 'busy') return;
    setState('busy');
    const link = readLink(reference);
    try {
      await copyLink(link);
      setState('copied');
    } catch {
      // The wallet app refused the copy: show the link, so that it can be copied by hand.
      try { setUrl(await link); setState('shown'); } catch { setState('failed'); }
    }
  }
  return <>
    <button type="button" className={className} disabled={state === 'busy'} onClick={() => void run()}>{t.button}</button>
    {(state === 'copied' || state === 'shown') && <p role="status">{state === 'copied' ? t.copied : t.copyThis}</p>}
    {state === 'shown' && <p dir="ltr" data-x-browser-link style={{ userSelect: 'all', WebkitUserSelect: 'all', overflowWrap: 'anywhere' }}>{url}</p>}
    {state === 'failed' && <p role="alert">{REWARD_X_PROMOTION_OAUTH_FEEDBACK_COPY[locale].failed}</p>}
  </>;
}
