'use client';

import {useEffect, useState} from 'react';
import {LANGUAGE_STORAGE_KEY, type SupportedLocale} from '@/lib/i18n/locales';
import {PreviewV2Provider} from '@/components/PreviewV2';
import {QaRoundRewardHome} from '@/qa/QaRoundRewardHome';
import {createPracticeServer} from './practiceServer';
import type {PracticeSituation} from './situations';

/** The real home screen. Every server request is answered in the page and no outside site is opened. */
export function PracticeHome({situation, locale}: {situation: PracticeSituation; locale: SupportedLocale}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const server = createPracticeServer(situation, locale);
    const realFetch = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return realFetch(input, init);
      await new Promise(done => setTimeout(done, 250));
      const post = (init?.method ?? 'GET').toUpperCase() !== 'GET';
      return server.answer(url, post ? JSON.parse(typeof init?.body === 'string' ? init.body : '{}') : null);
    };
    const keepInside = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.origin === window.location.origin) return;
      event.preventDefault();
      const shared = link.hostname === 'x.com';
      if (shared) {
        server.postOnX();
        document.dispatchEvent(new Event('visibilitychange'));
      }
      window.parent.postMessage({practice: shared ? 'shared' : 'outside'}, window.location.origin);
    };
    document.addEventListener('click', keepInside, true);
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, locale);
    setReady(true);
    return () => {
      window.fetch = realFetch;
      document.removeEventListener('click', keepInside, true);
    };
  }, [situation, locale]);
  useEffect(() => {
    if (!ready) return;
    // The live app says this once its home is up; it starts reading the other tabs ahead.
    document.documentElement.dataset.veinviteAppReady = 'true';
    window.dispatchEvent(new Event('veinvite-app-ready'));
  }, [ready]);
  return ready ? <PreviewV2Provider enabled><QaRoundRewardHome /></PreviewV2Provider> : null;
}
