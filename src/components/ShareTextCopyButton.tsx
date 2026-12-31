'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { copyText } from '@/lib/clipboardText';
import type { SupportedLocale } from '@/lib/i18n/locales';
import { SHARE_TEXT_COPY } from '@/lib/i18n/shareTextCopy';
import styles from './ShareTextCopyButton.module.css';

export function ShareTextCopyButton({ text, locale, deadline, onCopyStart }: {
  text: string; locale: SupportedLocale; deadline?: string | null; onCopyStart?: () => void;
}) {
  const t = SHARE_TEXT_COPY[locale];
  const id = useId();
  const limit = deadline == null ? Infinity : Date.parse(deadline);
  const [now, setNow] = useState(() => Date.now());
  const [result, setResult] = useState<{ text: string; state: 'busy' | 'copied' | 'manual' } | null>(null);
  const state = result?.text === text ? result.state : null;
  const field = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    const check = () => setNow(Date.now());
    const remaining = limit - Date.now();
    if (remaining <= 0 && now < limit) check();
    const timer = Number.isFinite(remaining) && remaining > 0
      ? window.setTimeout(check, Math.min(remaining, 2_147_000_000)) : undefined;
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [limit, now]);

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = window.setTimeout(() => setResult(null), 2000);
    return () => window.clearTimeout(timer);
  }, [state, text]);

  useEffect(() => {
    if (state === 'manual') {
      field.current?.focus();
      field.current?.select();
    }
  }, [state]);

  if (!text || !(now < limit)) return null;

  async function run() {
    if (busy.current || !(Date.now() < limit)) return;
    busy.current = true;
    onCopyStart?.();
    setResult({ text, state: 'busy' });
    try {
      await copyText(text);
      setResult({ text, state: 'copied' });
    } catch {
      setResult({ text, state: 'manual' });
    } finally {
      busy.current = false;
    }
  }

  return <div className={styles.copyText}>
    <button type="button" className={styles.copyButton} data-copy-share-text disabled={state === 'busy'} onClick={() => void run()}>
      {state === 'copied' ? t.copied : t.button}
    </button>
    <span className={styles.status} role="status" aria-live="polite">{state === 'copied' ? t.copied : ''}</span>
    {state === 'manual' && <>
      <p id={id} className={styles.manual} role="status">{t.manual}</p>
      <textarea ref={field} aria-labelledby={id} data-copy-share-fallback dir="ltr" readOnly rows={7}
        value={text} onFocus={event => event.currentTarget.select()} />
    </>}
  </div>;
}
