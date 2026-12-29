'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type AnimationEvent as ReactAnimationEvent,
} from 'react';
import Link from 'next/link';

import { AutoVoteSetting } from './game/AutoVote';
import { LanguageFlag } from './LanguageFlag';
import { ThemeSetting } from './ThemeSetting';
import {
  SOFT_FOCUS_MOTION_CSS,
  softFocusCloseDelay,
} from './SoftFocusMotion';
import {
  TransientSnackbar,
  type TransientFeedback,
} from './TransientSnackbar';
import { getLanguagePickerCopy } from '@/lib/i18n/languagePickerCopy';
import {
  buildLocalizedLanguageNames,
  matchesLanguageSearch,
  normalizeLanguageSearch,
  type LocalizedLanguageNames,
} from '@/lib/i18n/languageSearch';
import { SETTINGS_COPY } from '@/lib/i18n/settingsCopy';
import { NOTIFICATION_COPY } from '@/lib/i18n/notificationCopy';
import { nodeWallet } from '@/lib/networkAppViewHelpers';
import {
  LANGUAGE_OPTIONS,
  getLanguageOption,
  type LanguageOption,
  type Locale,
  type SupportedLocale,
} from '@/lib/i18n/locales';

const LANGUAGE_MODAL_CLOSE_FALLBACK_MS = 280;

function compareLanguageOptions(
  left: LanguageOption,
  right: LanguageOption,
): number {
  const byNativeName = left.nativeName.localeCompare(
    right.nativeName,
    'en',
    { sensitivity: 'base' },
  );

  if (byNativeName !== 0) {
    return byNativeName;
  }

  return left.englishName.localeCompare(
    right.englishName,
    'en',
    { sensitivity: 'base' },
  );
}

type WalletConfirmation = 'switch' | 'disconnect' | null;

export function AppSettings({
  locale,
  wallet,
  isWalletActionPending,
  onLocaleChange,
  onConnect,
  onConnectAnother,
  onDisconnect,
}: {
  locale: Locale;
  wallet: string | null;
  isWalletActionPending: boolean;
  onLocaleChange: (locale: SupportedLocale) => void;
  onConnect: () => void;
  onConnectAnother: () => Promise<void>;
  onDisconnect: () => Promise<void>;
}) {
  const [feedback, setFeedback] = useState<TransientFeedback | null>(null);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [languageClosing, setLanguageClosing] = useState(false);
  const [languageQuery, setLanguageQuery] = useState('');
  const [localizedLanguageNames, setLocalizedLanguageNames] =
    useState<LocalizedLanguageNames>({});
  const [walletConfirmation, setWalletConfirmation] =
    useState<WalletConfirmation>(null);
  const [walletConfirmationVisible, setWalletConfirmationVisible] =
    useState(false);
  const walletConfirmationCloseTimerRef = useRef<number | null>(null);
  const walletConfirmationRestoreFocusRef = useRef(true);
  const feedbackIdRef = useRef(0);
  const languageTriggerRef = useRef<HTMLButtonElement | null>(null);
  const languageDialogRef = useRef<HTMLDivElement | null>(null);
  const selectedLanguageRef = useRef<HTMLButtonElement | null>(null);
  const languageCloseFallbackRef = useRef<number | null>(null);
  const pendingLanguageRef = useRef<SupportedLocale | null>(null);
  const walletConfirmationDialogRef = useRef<HTMLDivElement | null>(null);
  const walletConfirmationCancelRef = useRef<HTMLButtonElement | null>(null);
  const walletConfirmationOpenerRef = useRef<HTMLButtonElement | null>(null);
  const t = SETTINGS_COPY[locale];
  const languageCopy = getLanguagePickerCopy(locale);
  const currentLanguage = getLanguageOption(locale);
  const normalizedLanguageQuery =
    normalizeLanguageSearch(languageQuery);
  const currentLanguageMatchesQuery = matchesLanguageSearch(
    currentLanguage,
    normalizedLanguageQuery,
    localizedLanguageNames,
  );
  const visibleLanguageOptions = LANGUAGE_OPTIONS
    .filter(
      (option) =>
        option.locale !== currentLanguage.locale,
    )
    .filter((option) =>
      matchesLanguageSearch(
        option,
        normalizedLanguageQuery,
        localizedLanguageNames,
      ),
    )
    .sort(compareLanguageOptions);

  const clearFeedback = useCallback(() => {
    setFeedback(null);
  }, []);

  const showWalletError = useCallback((text: string) => {
    feedbackIdRef.current += 1;
    setFeedback({
      id: feedbackIdRef.current,
      kind: 'error',
      text,
    });
  }, []);

  const runWalletAction = async (action: () => Promise<void>) => {
    clearFeedback();
    try {
      await action();
    } catch (actionError) {
      console.error('Wallet settings action failed:', actionError);
      showWalletError(t.actionError);
    }
  };

  const clearLanguageCloseFallback = useCallback(() => {
    if (languageCloseFallbackRef.current === null) return;
    window.clearTimeout(languageCloseFallbackRef.current);
    languageCloseFallbackRef.current = null;
  }, []);

  const finishLanguagePickerClose = useCallback(() => {
    clearLanguageCloseFallback();
    const nextLocale = pendingLanguageRef.current;
    pendingLanguageRef.current = null;
    setLanguageOpen(false);
    setLanguageClosing(false);
    setLanguageQuery('');

    if (
      nextLocale &&
      nextLocale !== currentLanguage.locale
    ) {
      onLocaleChange(nextLocale);
    }

    window.requestAnimationFrame(() =>
      languageTriggerRef.current?.focus(),
    );
  }, [
    clearLanguageCloseFallback,
    currentLanguage.locale,
    onLocaleChange,
  ]);

  const closeLanguagePicker = useCallback((
    nextLocale: SupportedLocale | null = null,
  ) => {
    if (!languageOpen || languageClosing) return;

    pendingLanguageRef.current =
      nextLocale && nextLocale !== currentLanguage.locale
        ? nextLocale
        : null;

    if (
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      finishLanguagePickerClose();
      return;
    }

    clearLanguageCloseFallback();
    setLanguageClosing(true);
    languageCloseFallbackRef.current = window.setTimeout(
      finishLanguagePickerClose,
      LANGUAGE_MODAL_CLOSE_FALLBACK_MS,
    );
  }, [
    clearLanguageCloseFallback,
    currentLanguage.locale,
    finishLanguagePickerClose,
    languageClosing,
    languageOpen,
  ]);

  const openLanguagePicker = useCallback(() => {
    clearFeedback();
    clearLanguageCloseFallback();
    pendingLanguageRef.current = null;
    setLanguageClosing(false);
    setLanguageOpen(true);
  }, [clearFeedback, clearLanguageCloseFallback]);

  const finishWalletConfirmationClose = useCallback(() => {
    if (walletConfirmationCloseTimerRef.current !== null) {
      window.clearTimeout(walletConfirmationCloseTimerRef.current);
      walletConfirmationCloseTimerRef.current = null;
    }
    setWalletConfirmation(null);
    setWalletConfirmationVisible(false);
    if (walletConfirmationRestoreFocusRef.current) {
      window.requestAnimationFrame(() =>
        walletConfirmationOpenerRef.current?.focus(),
      );
    }
    walletConfirmationRestoreFocusRef.current = true;
  }, []);

  const closeWalletConfirmation = useCallback((restoreFocus = true) => {
    if (!walletConfirmation || walletConfirmationCloseTimerRef.current !== null) {
      return;
    }
    walletConfirmationRestoreFocusRef.current = restoreFocus;
    setWalletConfirmationVisible(false);
    const delay = softFocusCloseDelay();
    if (delay === 0) {
      finishWalletConfirmationClose();
      return;
    }
    walletConfirmationCloseTimerRef.current = window.setTimeout(
      finishWalletConfirmationClose,
      delay,
    );
  }, [finishWalletConfirmationClose, walletConfirmation]);

  const openWalletConfirmation = (
    action: Exclude<WalletConfirmation, null>,
    opener: HTMLButtonElement,
  ) => {
    clearFeedback();
    if (walletConfirmationCloseTimerRef.current !== null) {
      window.clearTimeout(walletConfirmationCloseTimerRef.current);
      walletConfirmationCloseTimerRef.current = null;
    }
    walletConfirmationOpenerRef.current = opener;
    walletConfirmationRestoreFocusRef.current = true;
    setWalletConfirmationVisible(false);
    setWalletConfirmation(action);
  };

  useEffect(() => () => {
    clearLanguageCloseFallback();
    if (walletConfirmationCloseTimerRef.current !== null) {
      window.clearTimeout(walletConfirmationCloseTimerRef.current);
    }
  }, [clearLanguageCloseFallback]);

  useEffect(() => {
    if (!walletConfirmation) return;
    let revealFrame: number | null = null;
    const mountFrame = window.requestAnimationFrame(() => {
      revealFrame = window.requestAnimationFrame(() => {
        setWalletConfirmationVisible(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(mountFrame);
      if (revealFrame !== null) window.cancelAnimationFrame(revealFrame);
    };
  }, [walletConfirmation]);

  useEffect(() => {
    setLocalizedLanguageNames(
      buildLocalizedLanguageNames(locale),
    );
  }, [locale]);


  useEffect(() => {
    if (!languageOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [languageOpen]);

  useEffect(() => {
    if (!languageOpen) return;
    const focusFrame = window.requestAnimationFrame(() =>
      selectedLanguageRef.current?.focus(),
    );
    return () => window.cancelAnimationFrame(focusFrame);
  }, [languageOpen]);

  useEffect(() => {
    if (!languageOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeLanguagePicker();
        return;
      }

      if (event.key !== 'Tab' || !languageDialogRef.current) return;

      const focusable = Array.from(
        languageDialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );

      if (focusable.length < 1) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [languageOpen, closeLanguagePicker]);

  useEffect(() => {
    if (!walletConfirmation) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.requestAnimationFrame(() =>
      walletConfirmationCancelRef.current?.focus(),
    );

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeWalletConfirmation();
        return;
      }

      if (
        event.key !== 'Tab' ||
        !walletConfirmationDialogRef.current
      ) {
        return;
      }

      const focusable = Array.from(
        walletConfirmationDialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );

      if (focusable.length < 1) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [walletConfirmation, closeWalletConfirmation]);

  const handleLanguageModalAnimationEnd = (
    event: ReactAnimationEvent<HTMLDivElement>,
  ) => {
    if (
      event.target !== event.currentTarget ||
      !languageClosing
    ) {
      return;
    }
    finishLanguagePickerClose();
  };

  const confirmWalletAction = async () => {
    const action = walletConfirmation;
    if (
      !action ||
      isWalletActionPending ||
      walletConfirmationCloseTimerRef.current !== null
    ) {
      return;
    }

    closeWalletConfirmation(false);
    if (action === 'switch') {
      await runWalletAction(onConnectAnother);
      return;
    }
    await runWalletAction(onDisconnect);
  };

  const switchConfirmation = walletConfirmation === 'switch';

  return (
    <section className="settingsPage">
      <header><span>{t.eyebrow}</span><h1>{t.title}</h1></header>

      <section className="settingsCard">
        <div className="cardHeading">
          <h2>{t.walletTitle}</h2>
          {wallet ? <span className="connectedBadge"><i />{t.connected}</span> : null}
        </div>

        {wallet ? (
          <>
            <code>{nodeWallet(wallet)}</code>
            <div className="walletActions">
              <button
                type="button"
                className="secondarySettingAction"
                disabled={isWalletActionPending}
                onClick={(event) =>
                  openWalletConfirmation('switch', event.currentTarget)
                }
              >
                {isWalletActionPending ? t.working : t.connectAnother}
              </button>
              <button
                type="button"
                className="secondarySettingAction"
                disabled={isWalletActionPending}
                onClick={(event) =>
                  openWalletConfirmation('disconnect', event.currentTarget)
                }
              >
                {t.disconnect}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>{t.notConnected}</p>
            <button
              type="button"
              className="primarySettingAction"
              onClick={() => {
                clearFeedback();
                onConnect();
              }}
            >
              {t.connect}
            </button>
          </>
        )}
      </section>

      <ThemeSetting locale={locale} />
      <section className="settingsCard languageCard">
        <button
          ref={languageTriggerRef}
          type="button"
          className="languagePickerTrigger"
          aria-haspopup="dialog"
          aria-expanded={languageOpen}
          aria-controls="settings-language-dialog"
          onClick={openLanguagePicker}
        >
          <span className="languagePickerTitle">{t.languageTitle}</span>
          <span className="languagePickerCopy">
            <span className="languageSymbol" aria-hidden="true"><LanguageFlag locale={currentLanguage.locale} /></span>
            <strong dir={currentLanguage.direction}>{currentLanguage.nativeName}</strong>
          </span>
          <span className="languageChevron" aria-hidden="true">›</span>
        </button>
      </section>

      <AutoVoteSetting wallet={wallet} locale={locale} />

      <section className="settingsCard legalCard">
        <h2>{t.legalTitle}</h2>
        <Link href="/privacy">{t.privacy}<span aria-hidden="true">›</span></Link>
        <Link href="/terms">{t.terms}<span aria-hidden="true">›</span></Link>
      </section>

      {walletConfirmation ? (
        <div
          className="confirmationBackdrop veinviteSoftFocusBackdrop"
          data-open={walletConfirmationVisible ? 'true' : 'false'}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeWalletConfirmation();
            }
          }}
        >
          <div
            ref={walletConfirmationDialogRef}
            className="confirmationModal veinviteSoftFocusPanel"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="wallet-confirmation-title"
            aria-describedby="wallet-confirmation-body"
          >
            <div className="confirmationIcon" aria-hidden="true">
              {switchConfirmation ? '↔' : '⏻'}
            </div>
            <h2 id="wallet-confirmation-title">
              {switchConfirmation
                ? t.switchConfirmTitle
                : t.disconnectConfirmTitle}
            </h2>
            <p id="wallet-confirmation-body">
              {switchConfirmation
                ? t.switchConfirmBody
                : t.disconnectConfirmBody}
            </p>
            <div className="confirmationActions">
              <button
                ref={walletConfirmationCancelRef}
                type="button"
                className="confirmationCancel"
                onClick={() => closeWalletConfirmation()}
              >
                {t.cancel}
              </button>
              <button
                type="button"
                className={
                  switchConfirmation
                    ? 'confirmationConfirm'
                    : 'confirmationConfirm disconnectConfirm'
                }
                disabled={isWalletActionPending}
                onClick={() => void confirmWalletAction()}
              >
                {isWalletActionPending
                  ? t.working
                  : switchConfirmation
                    ? t.switchConfirmAction
                    : t.disconnectConfirmAction}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {languageOpen ? (
        <div
          className={
            languageClosing
              ? 'languageModalBackdrop closing'
              : 'languageModalBackdrop'
          }
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) {
              closeLanguagePicker();
            }
          }}
        >
          <div
            id="settings-language-dialog"
            ref={languageDialogRef}
            className={
              languageClosing
                ? 'languageModal closing'
                : 'languageModal'
            }
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-language-dialog-title"
            aria-describedby="settings-language-dialog-note"
            onAnimationEnd={handleLanguageModalAnimationEnd}
          >
            <div className="languageModalHeader">
              <div>
                <h2 id="settings-language-dialog-title">{t.languageTitle}</h2>
                <p id="settings-language-dialog-note">{t.languageNote}</p>
              </div>
              <button type="button" className="languageClose" aria-label={t.close} onClick={() => closeLanguagePicker()}>×</button>
            </div>

            <div className="selectedLanguageBlock">
              <button
                ref={selectedLanguageRef}
                type="button"
                className="languageOption selected"
                aria-pressed="true"
                onClick={() => closeLanguagePicker()}
              >
                <span className="languageOptionSymbol" aria-hidden="true"><LanguageFlag locale={currentLanguage.locale} /></span>
                <span className="languageOptionCopy">
                  <strong dir={currentLanguage.direction}>{currentLanguage.nativeName}</strong>
                  {currentLanguage.englishName !== currentLanguage.nativeName ? (
                    <small dir="ltr">{currentLanguage.englishName}</small>
                  ) : null}
                </span>
                <span className="languageCheck" aria-hidden="true">✓</span>
              </button>
            </div>

            <label className="languageSearch">
              <span aria-hidden="true">⌕</span>
              <input
                type="search"
                value={languageQuery}
                onChange={(event) => setLanguageQuery(event.target.value)}
                placeholder={languageCopy.searchPlaceholder}
                aria-label={languageCopy.searchPlaceholder}
                autoComplete="off"
                spellCheck={false}
                dir="auto"
              />
            </label>

            <div className="languageOptionList" role="group" aria-label={t.languageTitle}>
              {visibleLanguageOptions.length > 0 ? (
                visibleLanguageOptions.map((option) => (
                  <button
                    key={option.locale}
                    type="button"
                    className="languageOption"
                    aria-pressed="false"
                    onClick={() => closeLanguagePicker(option.locale)}
                  >
                    <span className="languageOptionSymbol" aria-hidden="true"><LanguageFlag locale={option.locale} /></span>
                    <span className="languageOptionCopy">
                      <strong dir={option.direction}>{option.nativeName}</strong>
                      {option.englishName !== option.nativeName ? (
                        <small dir="ltr">{option.englishName}</small>
                      ) : null}
                    </span>
                    <span className="languageCheck" aria-hidden="true" />
                  </button>
                ))
              ) : normalizedLanguageQuery && !currentLanguageMatchesQuery ? (
                <div className="languageNoResults" role="status">
                  {languageCopy.noResults}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <style>{SOFT_FOCUS_MOTION_CSS}</style>

      <TransientSnackbar
        feedback={feedback}
        closeLabel={NOTIFICATION_COPY[locale].closeAria}
        onDismiss={clearFeedback}
      />

      <style jsx>{`
        .settingsPage { width:min(100%,560px); margin:0 auto; padding-bottom:12px; }
        header > span { color:var(--gx-gold-text); font-size:.7rem; font-weight:950; letter-spacing:.12em; }
        h1 { margin:8px 0 0; font-size:clamp(2rem,8vw,2.75rem); line-height:1.05; letter-spacing:-.05em; overflow-wrap:anywhere; }
        .settingsCard { box-sizing:border-box; margin-top:14px; padding:20px 18px; border:1px solid var(--gx-line); border-radius:26px; background:transparent; }
        .cardHeading { display:flex; align-items:center; justify-content:space-between; gap:12px; }
        h2 { margin:0; font-size:1.13rem; letter-spacing:-.02em; }
        p { margin:9px 0 0; color:var(--gx-sub); font-size:.88rem; line-height:1.5; overflow-wrap:anywhere; text-wrap:balance; }
        code { display:block; margin-top:8px; color:var(--gx-sub); font:inherit; font-size:.94rem; overflow-wrap:anywhere; }
        .connectedBadge { min-height:28px; padding:0 11px; display:inline-flex; align-items:center; gap:6px; border:1px solid var(--gx-line); border-radius:999px; color:var(--gx-gold-text); font-size:.78rem; font-weight:800; }
        .connectedBadge i { width:6px; height:6px; border-radius:50%; background:var(--gx-gold); }
        .walletActions { margin-top:14px; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; }
        .primarySettingAction,.secondarySettingAction { width:100%; min-height:52px; padding:8px 10px; border-radius:16px; font:inherit; font-size:.92rem; font-weight:800; line-height:1.25; overflow-wrap:anywhere; cursor:pointer; transition:transform 90ms ease; }
        .primarySettingAction:active:not(:disabled),.secondarySettingAction:active:not(:disabled),.confirmationCancel:active:not(:disabled),.confirmationConfirm:active:not(:disabled){transform:scale(.98)}
        .primarySettingAction { margin-top:15px; border:0; background:var(--gx-gold); color:var(--gx-on-gold); }
        .walletActions .primarySettingAction { margin-top:0; }
        .secondarySettingAction { border:1px solid var(--gx-edge); background:transparent; color:var(--gx-ink); }
        button:disabled { opacity:.48; cursor:not-allowed; }
        .languageCard { padding:0; }
        .languagePickerTrigger { width:100%; min-height:64px; padding:10px 18px; display:flex; align-items:center; justify-content:space-between; gap:10px; border:0; border-radius:25px; background:transparent; color:var(--gx-ink); font:inherit; cursor:pointer; text-align:start; }
        .languagePickerTitle { font-size:1.13rem; font-weight:800; letter-spacing:-.02em; }
        .languagePickerTrigger:hover { border-color:var(--gx-line); background:transparent; }
        .languagePickerTrigger:focus-visible { outline:2px solid var(--gx-gold-edge); outline-offset:2px; }
        .languageSymbol,.languageOptionSymbol { display:grid; place-items:center; overflow:hidden; border-radius:7px; background:transparent; box-shadow:none; }
        .languageSymbol { width:27px; height:18px; }
        .languageOptionSymbol { width:32px; height:22px; }
        .languageSymbol :global(svg),.languageOptionSymbol :global(svg),.languageSymbol :global(img),.languageOptionSymbol :global(img) { width:100%; height:100%; display:block; object-fit:contain; }
        .languagePickerCopy { min-width:0; margin-inline-start:auto; display:flex; align-items:center; gap:8px; }
        .languagePickerCopy strong { font-size:.94rem; overflow-wrap:anywhere; unicode-bidi:isolate; }
        .languageChevron { width:14px; font-weight:700; color:var(--gx-sub); font-size:1.45rem; line-height:1; text-align:center; }
        :global([dir='rtl']) .languageChevron { transform:scaleX(-1); }
        .legalCard :global(a) { min-height:48px; display:flex; align-items:center; justify-content:space-between; gap:12px; border-top:1px solid var(--gx-line); color:var(--gx-ink); font-size:.94rem; font-weight:700; text-decoration:none; }
        .legalCard { padding-bottom:8px; }
        .legalCard h2 { margin-bottom:6px; }
        .legalCard :global(h2 + a) { border-top:0; }
        .confirmationBackdrop,.languageModalBackdrop { position:fixed; z-index:1450; inset:0; box-sizing:border-box; display:grid; place-items:center; padding:20px; background:rgba(0, 0, 0, .7); backdrop-filter:blur(8px); }
        .languageModalBackdrop { animation:languageBackdropIn 180ms ease-out both; }
        .languageModalBackdrop.closing { animation:languageBackdropOut 140ms ease-in both; }
        .confirmationModal { width:min(100%,410px); box-sizing:border-box; padding:24px 20px 18px; border:1px solid var(--gx-line); border-radius:26px; background:var(--gx-bg); text-align:center; }
        .confirmationIcon { width:56px; height:56px; margin:0 auto 14px; display:grid; place-items:center; border:2px solid var(--gx-gold-edge); border-radius:50%; color:var(--gx-gold-text); font-size:1.4rem; font-weight:900; }
        .confirmationModal h2 { font-size:1.25rem; text-wrap:balance; }
        .confirmationModal p { max-width:330px; margin:10px auto 0; color:var(--gx-sub); font-size:.92rem; }
        .confirmationActions { margin-top:18px; display:grid; grid-template-columns:1fr 1.25fr; gap:9px; }
        .confirmationCancel,.confirmationConfirm { min-height:52px; padding:8px 10px; border-radius:16px; font:inherit; font-size:.94rem; font-weight:800; line-height:1.25; cursor:pointer; transition:transform 90ms ease; }
        .confirmationCancel { border:1px solid var(--gx-edge); background:transparent; color:var(--gx-ink); }
        .confirmationConfirm { border:0; background:var(--gx-gold); color:var(--gx-on-gold); }
        .confirmationConfirm.disconnectConfirm { border:1px solid var(--gx-line); background:transparent; color:var(--gx-bad); }
        .confirmationCancel:focus-visible,.confirmationConfirm:focus-visible { outline:2px solid var(--gx-gold-edge); outline-offset:2px; }
        .languageModal { --language-modal-offset:8px; width:min(100%,430px); max-height:min(78dvh,680px); min-height:0; box-sizing:border-box; padding:20px; display:flex; flex-direction:column; overflow:hidden; border:1px solid var(--gx-line); border-radius:26px; background:var(--gx-bg); animation:languageModalIn 180ms cubic-bezier(.2,.8,.2,1) both; }
        .languageModal.closing { animation:languageModalOut 140ms ease-in both; }
        .languageModalHeader { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; }
        .languageModalHeader > div { min-width:0; }
        .languageModalHeader p { margin-top:6px; }
        .languageClose { flex:0 0 auto; width:36px; height:36px; display:grid; place-items:center; border:1px solid var(--gx-line); border-radius:11px; background:transparent; color:var(--gx-ink); font:inherit; font-size:1.2rem; cursor:pointer; }
        .languageClose:focus-visible,.languageOption:focus-visible,.languageSearch:focus-within { outline:2px solid var(--gx-gold-edge); outline-offset:2px; }
        .selectedLanguageBlock { margin-top:16px; padding-bottom:9px; border-bottom:1px solid var(--gx-line); }
        .languageSearch { min-height:46px; margin-top:9px; padding:0 11px; display:grid; grid-template-columns:20px minmax(0,1fr); align-items:center; gap:8px; border:1px solid var(--gx-line); border-radius:13px; background:transparent; color:var(--gx-sub); }
        .languageSearch > span { text-align:center; font-size:1.02rem; line-height:1; }
        .languageSearch input { width:100%; min-width:0; border:0; outline:0; background:transparent; color:var(--gx-ink); font:inherit; font-size:1rem; line-height:1.25; }
        .languageSearch input::placeholder { color:var(--gx-dim); opacity:1; }
        .languageSearch input::-webkit-search-cancel-button { opacity:.72; }
        .languageOptionList { min-height:0; margin-top:9px; display:grid; gap:7px; overflow:auto; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; padding:0 3px 3px 0; scrollbar-width:thin; }
        .languageOption { width:100%; min-height:52px; padding:7px 10px; display:grid; grid-template-columns:32px minmax(0,1fr) 26px; align-items:center; gap:10px; border:1px solid var(--gx-line); border-radius:14px; background:transparent; color:var(--gx-sub); font:inherit; text-align:left; cursor:pointer; }
        .languageOption:hover { border-color:var(--gx-line); }
        .languageOption.selected { border-color:var(--gx-gold-edge); background:transparent; color:var(--gx-gold-text); }
        .languageOptionCopy { min-width:0; display:grid; gap:2px; text-align:left; }
        .languageOptionCopy strong { min-width:0; font-size:.94rem; line-height:1.25; overflow-wrap:anywhere; unicode-bidi:isolate; }
        .languageOptionCopy small { color:var(--gx-dim); font-size:.78rem; line-height:1.25; overflow-wrap:anywhere; unicode-bidi:isolate; }
        .languageOption.selected .languageOptionCopy small { color:var(--gx-gold-text); }
        .languageCheck { width:24px; height:24px; display:grid; place-items:center; border-radius:50%; color:var(--gx-on-gold); font-size:.72rem; font-weight:950; }
        .languageOption.selected .languageCheck { background:var(--gx-gold); }
        .languageNoResults { min-height:76px; display:grid; place-items:center; padding:16px; color:var(--gx-sub); font-size:.78rem; line-height:1.45; text-align:center; }
        @keyframes languageBackdropIn { from { opacity:0; } to { opacity:1; } }
        @keyframes languageBackdropOut { from { opacity:1; } to { opacity:0; } }
        @keyframes languageModalIn { from { opacity:0; transform:translateY(var(--language-modal-offset)); } to { opacity:1; transform:translateY(0); } }
        @keyframes languageModalOut { from { opacity:1; transform:translateY(0); } to { opacity:0; transform:translateY(var(--language-modal-offset)); } }
        @media (max-width:560px) {
          .confirmationBackdrop,.languageModalBackdrop { place-items:end center; padding:0; }
          .confirmationModal,.languageModal { width:100%; padding:20px 18px calc(20px + env(safe-area-inset-bottom)); border-radius:26px 26px 0 0; border-bottom:0; }
          .languageModal { --language-modal-offset:14px; max-height:min(82dvh,680px); }
          .confirmationActions { grid-template-columns:1fr; }
          .confirmationCancel { order:2; }
        }
        @media (prefers-reduced-motion: reduce) {
          .languageModalBackdrop,.languageModal { animation:none !important; }
          .primarySettingAction,.secondarySettingAction,.confirmationCancel,.confirmationConfirm { transition:none; }
          .primarySettingAction:active:not(:disabled),.secondarySettingAction:active:not(:disabled),.confirmationCancel:active:not(:disabled),.confirmationConfirm:active:not(:disabled) { transform:none; }
        }
      `}</style>
    </section>
  );
}
