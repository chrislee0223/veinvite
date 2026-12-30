'use client';

import { useEffect } from 'react';

import { FairPlayNotice } from '@/components/FairPlayNotice';
import { WalletRestrictionSurface } from '@/components/WalletSessionGate';
import { LANGUAGE_STORAGE_KEY, type SupportedLocale } from '@/lib/i18n/locales';
import type { RestrictionCause } from '@/lib/sybil/v2/restrictionCause';
import { PracticeHome } from './practice/PracticeHome';

const WALLET = '0x' + '1'.repeat(40);

/** The announcement over the home screen, or the screen of a restricted person. */
export function QaFairPlay({ locale, cause }: { locale: SupportedLocale; cause: RestrictionCause | null }) {
  useEffect(() => { window.localStorage.setItem(LANGUAGE_STORAGE_KEY, locale); }, [locale]);
  return cause ? (
    <WalletRestrictionSurface locale={locale} walletAddress={WALLET} restrictionKind="BLACKLIST" previewCause={cause}
      isDisconnecting={false} onChooseAnother={() => {}} onDisconnect={() => {}} />
  ) : <><PracticeHome situation="claim" locale={locale} /><FairPlayNotice locale={locale} preview /></>;
}
