'use client';

import { useSyncExternalStore } from 'react';
import { THEME_COPY } from '@/lib/i18n/themeCopy';
import type { Locale } from '@/lib/i18n/locales';
import { THEME_CHOICES, chooseTheme, readThemeChoice, subscribeTheme } from '@/lib/theme';

export function ThemeSetting({ locale }: { locale: Locale }) {
  const choice = useSyncExternalStore(subscribeTheme, readThemeChoice, () => 'auto' as const);
  const [title, ...labels] = THEME_COPY[locale];
  return (
    <section className="themeSetting">
      <h2 id="theme-setting-title">{title}</h2>
      <div role="group" aria-labelledby="theme-setting-title">
        {THEME_CHOICES.map((value, index) => (
          <button key={value} type="button" aria-pressed={choice === value} onClick={() => chooseTheme(value)}>
            {labels[index]}
          </button>
        ))}
      </div>
      <style jsx>{`
        .themeSetting { box-sizing:border-box; margin-top:14px; padding:20px 18px; border:1px solid var(--gx-line); border-radius:26px; }
        h2 { margin:0; font-size:1.13rem; letter-spacing:-.02em; }
        div { margin-top:14px; padding:4px; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px; border:1px solid var(--gx-line); border-radius:18px; }
        button { min-width:0; min-height:46px; padding:6px 4px; border:1px solid transparent; border-radius:14px; background:none; color:var(--gx-sub); font:inherit; font-size:.92rem; font-weight:700; line-height:1.2; overflow-wrap:anywhere; cursor:pointer; }
        button[aria-pressed='true'] { border-color:var(--gx-gold-edge); color:var(--gx-gold-text); font-weight:800; }
        button:focus-visible { outline:2px solid var(--gx-gold-edge); outline-offset:2px; }
      `}</style>
    </section>
  );
}
