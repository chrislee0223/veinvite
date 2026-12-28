'use client';

import { Brand } from './Brand';
import { LanguageFlag } from './LanguageFlag';
import { LANGUAGE_SELECT_COPY } from '@/lib/i18n/languageSelectCopy';
import {
  LANGUAGE_OPTIONS,
  isLocale,
  type Locale,
  type SupportedLocale,
} from '@/lib/i18n/locales';
import {
  markPendingManualLanguage,
} from '@/lib/i18n/languageStorage';

type LanguageSelectV2Props = {
  locale: Locale;
  onSelect: (locale: SupportedLocale) => void;
  onContinue: () => void;
};

export function LanguageSelectV2({ locale, onSelect, onContinue }: LanguageSelectV2Props) {
  const t = LANGUAGE_SELECT_COPY[locale];

  const selectLanguage = (nextLocale: SupportedLocale) => {
    markPendingManualLanguage(nextLocale);
    onSelect(nextLocale);
  };

  const continueWithLanguage = () => {
    // Pressing Continue is an explicit confirmation even when the initially
    // suggested language was already correct and no language card was tapped.
    // The legacy Locale alias is string-wide, so narrow at the persistence
    // boundary instead of casting an unsupported value into storage.
    if (isLocale(locale)) {
      markPendingManualLanguage(locale);
    }
    onContinue();
  };

  return (
    <main className="screen">
      <header className="topBar"><Brand /></header>
      <section className="card">
        <h1>{t.title}</h1>

        <div className="languageGrid" role="group" aria-label={t.chooseAria}>
          {LANGUAGE_OPTIONS.map((option) => {
            const selected = option.locale === locale;
            return (
              <button
                key={option.locale}
                type="button"
                className={selected ? 'languageCard selected' : 'languageCard'}
                onClick={() => selectLanguage(option.locale)}
                aria-pressed={selected}
              >
                <span className="symbol" aria-hidden="true"><LanguageFlag locale={option.locale} /></span>
                <span className="languageText" dir={option.direction}>
                  <strong>{option.nativeName}</strong>
                </span>
                <span className="check">{selected ? '✓' : ''}</span>
              </button>
            );
          })}
        </div>

        <button type="button" className="gx-btn" onClick={continueWithLanguage}>
          {t.continue}<span className="continueArrow" aria-hidden="true">›</span>
        </button>
        <p className="note">{t.note}</p>
      </section>

      <style jsx>{`
        .screen { min-height:100svh; width:100%; box-sizing:border-box; display:flex; flex-direction:column; align-items:center; padding:18px 16px 32px; color:var(--gx-ink); background:var(--gx-bg); }
        .topBar { width:min(100%,520px); min-height:44px; display:flex; align-items:center; margin-bottom:18px; }
        .card { width:min(100%,520px); box-sizing:border-box; padding:24px 18px 18px; border:1px solid var(--gx-line); border-radius:26px; }
        h1 { margin:0 0 18px; text-align:center; font-size:27px; line-height:1.25; overflow-wrap:anywhere; }
        .languageGrid { display:grid; gap:9px; max-height:clamp(180px,calc(100svh - 410px),480px); overflow:auto; scrollbar-width:thin; }
        .languageCard { width:100%; min-height:56px; box-sizing:border-box; display:grid; grid-template-columns:42px 1fr 26px; align-items:center; gap:12px; padding:9px 13px; border:1px solid var(--gx-line); border-radius:16px; background:none; color:var(--gx-ink); text-align:start; cursor:pointer; }
        .languageCard:hover { border-color:var(--gx-edge); }
        .languageCard.selected { border-color:var(--gx-gold-edge); }
        .symbol { width:42px; height:28px; display:grid; place-items:center; overflow:hidden; border-radius:6px; }
        .symbol :global(svg), .symbol :global(img) { width:100%; height:100%; display:block; object-fit:contain; }
        .languageText { min-width:0; unicode-bidi:isolate; }
        .languageText strong { display:block; font-size:16px; font-weight:800; overflow-wrap:anywhere; }
        .check { width:26px; height:26px; display:grid; place-items:center; border:1px solid var(--gx-line); border-radius:50%; font-size:13px; }
        .selected .check { border-color:var(--gx-gold); background:var(--gx-gold); color:var(--gx-on-gold); }
        .note { margin:12px 0 0; text-align:center; color:var(--gx-sub); font-size:13px; }
      `}</style>
    </main>
  );
}
