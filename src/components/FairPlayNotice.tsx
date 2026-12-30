'use client';

import { useEffect, useRef, useState } from 'react';

import { GameIcon } from './game/GameUi';
import { FAIR_PLAY_COPY } from '@/lib/i18n/fairPlayCopy';
import type { Locale } from '@/lib/i18n/locales';

const SEEN = 'veinvite-fair-play-seen-v1';

/** The rules in the guide and in the notice are the same list. */
export function FairPlayRules({ locale }: { locale: Locale }) {
  const [, intro, coins, friends, gathering, person, help, wrong] = FAIR_PLAY_COPY[locale];
  return (
    <div className="fairPlay">
      <p>{intro}</p>
      <ul>
        {([['swap', coins], ['gift', friends], ['wallet', gathering], ['friend', person]] as const).map(([icon, text]) => (
          <li key={icon}><span><GameIcon name={icon} size={22} /></span>{text}</li>
        ))}
        <li className="fine"><span><GameIcon name="check" size={22} /></span>{help}</li>
      </ul>
      <p>{wrong}</p>
      <style jsx>{`
        .fairPlay { color:var(--gx-ink); font-size:15px; line-height:1.5; text-align:start; }
        p { margin:0; color:var(--gx-sub); font-size:14px; line-height:1.55; }
        ul { display:grid; gap:12px; margin:16px 0; padding:0; list-style:none; }
        li { display:flex; align-items:center; gap:12px; overflow-wrap:anywhere; }
        li:lang(ko) { word-break:keep-all; }
        li span { flex:none; width:42px; height:42px; display:grid; place-items:center; border:1px solid var(--gx-line); border-radius:14px; color:var(--gx-bad); }
        li.fine span { color:var(--gx-gold-text); }
      `}</style>
    </div>
  );
}

/** Shown once on each device after login. */
export function FairPlayNotice({ locale, preview = false }: { locale: Locale; preview?: boolean }) {
  const [open, setOpen] = useState(preview);
  const confirm = useRef<HTMLButtonElement | null>(null);
  const [title, , , , , , , , button] = FAIR_PLAY_COPY[locale];

  useEffect(() => {
    if (preview) return;
    try {
      if (window.localStorage.getItem(SEEN) === null) setOpen(true);
    } catch {
      // Without storage it would come back on every visit. The guide has the same rules.
    }
  }, [preview]);

  useEffect(() => {
    if (!open) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    confirm.current?.focus({ preventScroll: true });
    return () => { document.body.style.overflow = before; };
  }, [open]);

  if (!open) return null;
  return (
    <div className="modalBackdrop fairPlayBackdrop" role="presentation">
      <section className="modalCard fairPlayCard" role="dialog" aria-modal="true" aria-labelledby="fair-play-title"
        onKeyDown={event => { if (event.key === 'Tab') event.preventDefault(); }}>
        <h2 id="fair-play-title">{title}</h2>
        <FairPlayRules locale={locale} />
        <button ref={confirm} type="button" className="uiMainButton" onClick={() => {
          try { window.localStorage.setItem(SEEN, '1'); } catch { /* It only comes back later. */ }
          setOpen(false);
        }}>{button}</button>
      </section>
      <style jsx>{`
        .fairPlayBackdrop { position:fixed; z-index:150; inset:0; display:grid; place-items:center; padding:16px; background:rgba(0,0,0,.7); }
        .fairPlayCard { width:min(100%,440px); max-height:min(92svh,760px); box-sizing:border-box; overflow-y:auto; padding:26px 20px 20px; background:var(--gx-bg); color:var(--gx-ink); }
        h2 { margin:0 0 8px; font-size:21px; line-height:1.3; text-align:start; text-wrap:balance; }
        button { width:100%; margin-top:20px; border:0; background:var(--gx-gold); color:var(--gx-on-gold); font:inherit; font-size:17px; font-weight:800; cursor:pointer; }
      `}</style>
    </div>
  );
}
