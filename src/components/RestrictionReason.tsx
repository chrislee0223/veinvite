'use client';

import { useEffect, useState } from 'react';

import { RESTRICTION_REASON_COPY } from '@/lib/i18n/restrictionReasonCopy';
import type { Locale } from '@/lib/i18n/locales';
import type { RestrictionCause } from '@/lib/sybil/v2/restrictionCause';

const TELEGRAM_URL = 'https://t.me/Veinvite_vet';

/** Why the announced rules restricted this wallet. */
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

  if (!cause) return null;
  return (
    <>
      <p>{copy[cause]}</p>
      <style jsx>{`
        p { margin:0; padding:12px 14px; border:1px solid var(--gx-line); border-radius:16px; font-size:15px; font-weight:700; line-height:1.5; overflow-wrap:anywhere; }
      `}</style>
    </>
  );
}

/** The other way to ask, below the review request. */
export function TelegramContact({ locale }: { locale: Locale }) {
  return (
    <>
      <a href={TELEGRAM_URL} target="_blank" rel="noopener noreferrer">{RESTRICTION_REASON_COPY[locale].ask}</a>
      <style jsx>{`
        a { min-height:44px; display:grid; place-items:center; color:var(--gx-gold-text); font-size:15px; font-weight:700; }
      `}</style>
    </>
  );
}
