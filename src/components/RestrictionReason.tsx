'use client';

import { useEffect, useState } from 'react';

import { RESTRICTION_REASON_COPY } from '@/lib/i18n/restrictionReasonCopy';
import type { Locale } from '@/lib/i18n/locales';
import type { RestrictionCause } from '@/lib/sybil/v2/restrictionCause';

export const TELEGRAM_URL = 'https://t.me/Veinvite_vet';

/** Why the announced rules restricted this wallet, and where to ask. */
export function RestrictionReason({ walletAddress, locale, preview = null }: {
  walletAddress: string; locale: Locale; preview?: RestrictionCause | null;
}) {
  const [cause, setCause] = useState<RestrictionCause | null>(preview);
  const copy = RESTRICTION_REASON_COPY[locale];

  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    fetch('/api/auth/restriction', { cache: 'no-store', credentials: 'include', signal: controller.signal,
      headers: { 'X-VeInvite-Expected-Wallet': walletAddress } })
      .then(async response => response.ok ? (await response.json()).cause ?? null : null)
      .then(setCause)
      // The screen already says that participation is restricted. The reason is an extra.
      .catch(() => {});
    return () => controller.abort();
  }, [walletAddress, preview]);

  return (
    <>
      {cause ? <p>{copy[cause]}</p> : null}
      <a href={TELEGRAM_URL} target="_blank" rel="noopener noreferrer">{copy.ask}</a>
      <style jsx>{`
        p { margin:0; padding:12px 14px; border:1px solid var(--gx-line); border-radius:16px; font-size:15px; font-weight:700; line-height:1.5; overflow-wrap:anywhere; }
        a { min-height:44px; display:grid; place-items:center; color:var(--gx-gold-text); font-size:15px; font-weight:700; }
      `}</style>
    </>
  );
}
