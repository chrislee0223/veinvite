'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { newUsersOnlyHelp } from '@/lib/i18n/newUsersOnlyCopy';
import { PreviewV2 } from './PreviewV2';
import Link from 'next/link';
import {
  useConnectModal,
  useCurrentLanguage,
} from '@vechain/vechain-kit';

import { ClaimBodyUnreadable, claimWithLostAnswerRetry } from '@/lib/memberScreenRecovery';
import { takeEarlyInvite } from '@/lib/invitePagePrefetch';
import { Brand } from './Brand';
import { GameIcon, GameScreen, StepMap } from './game/GameUi';
import { WalletStep } from './game/WalletStep';
import { InviteLandingV2 } from './InviteLandingV2';
import { LanguageSelectV2 } from './LanguageSelectV2';
import { useActiveWallet } from './WalletControl';
import { INVITEE_COPY } from '@/lib/i18n/inviteeCopy';
import { REFERRAL_LINK_COPY } from '@/lib/i18n/referralLinkCopy';
import {
  LANGUAGE_STORAGE_KEY,
  isLocale,
  localeFromLanguageTag,
  resolveBrowserLocale,
  type SupportedLocale,
} from '@/lib/i18n/locales';
import {
  reportProductAnalyticsEvent,
  type ProductAnalyticsFailureCode,
} from '@/lib/productAnalytics';
import type { InviteRecord } from '@/lib/types';
import { requestInviteWalletSessionRecovery, shortInviteWalletAddress, withoutFinalStop } from '@/lib/inviteClientRecovery';

type Step =
  | 'loading'
  | 'landing'
  | 'wallet'
  | 'checking'
  | 'success'
  | 'error';
type ErrorCode =
  | 'invalidLink'
  | 'linkCheck'
  | 'full'
  | 'existing'
  | 'selfReferral'
  | 'other'
  | 'eligibility';
type EntryClass = 'new_user' | 'returning_user';

export type PermanentReferralQaState =
  | 'boot'
  | 'language-setup'
  | 'link-checking'
  | 'landing'
  | 'wallet-required'
  | 'wallet-connected'
  | 'eligibility-checking'
  | 'success-new'
  | 'success-returning'
  | 'error-invalid'
  | 'error-slots-full'
  | 'error-existing'
  | 'error-self'
  | 'error-already-referred'
  | 'error-eligibility';

export type PermanentReferralQaPreview = {
  state: PermanentReferralQaState;
  locale?: SupportedLocale;
};

type StatusResponse = {
  outcome?: 'available' | 'slots_full' | 'invalid_link' | 'server_error';
};

type ClaimResponse = {
  outcome?: string;
  invite?: InviteRecord;
  inviteCode?: string;
  entryClass?: EntryClass | 'active_existing_user';
};

type QaPreviewSeed = {
  languageReady: boolean;
  showLanguageSetup: boolean;
  step: Step;
  errorCode: ErrorCode;
  entryClass: EntryClass;
  walletConnected: boolean;
};

const REFERRAL_LINK_STATUS_TIMEOUT_MS = 12_000;
const REFERRAL_CLAIM_TIMEOUT_MS = 60_000;

const QA_PREVIEW_WALLET =
  '0x1234567890abcdef1234567890abcdef12345678';

function qaPreviewSeed(state: PermanentReferralQaState): QaPreviewSeed {
  if (state === 'boot') {
    return {
      languageReady: false,
      showLanguageSetup: true,
      step: 'loading',
      errorCode: 'invalidLink',
      entryClass: 'new_user',
      walletConnected: false,
    };
  }

  if (state === 'language-setup') {
    return {
      languageReady: true,
      showLanguageSetup: true,
      step: 'loading',
      errorCode: 'invalidLink',
      entryClass: 'new_user',
      walletConnected: false,
    };
  }

  const base: QaPreviewSeed = {
    languageReady: true,
    showLanguageSetup: false,
    step: 'landing',
    errorCode: 'invalidLink',
    entryClass: 'new_user',
    walletConnected: false,
  };

  if (state === 'link-checking') return { ...base, step: 'loading' };
  if (state === 'landing') return base;
  if (state === 'wallet-required') return { ...base, step: 'wallet' };
  if (state === 'wallet-connected') {
    return { ...base, step: 'wallet', walletConnected: true };
  }
  if (state === 'eligibility-checking') {
    return { ...base, step: 'checking', walletConnected: true };
  }
  if (state === 'success-new') {
    return {
      ...base,
      step: 'success',
      entryClass: 'new_user',
      walletConnected: true,
    };
  }
  if (state === 'success-returning') {
    return {
      ...base,
      step: 'success',
      entryClass: 'returning_user',
      walletConnected: true,
    };
  }

  const errorCode: ErrorCode =
    state === 'error-invalid'
      ? 'invalidLink'
      : state === 'error-slots-full'
        ? 'full'
        : state === 'error-existing'
          ? 'existing'
          : state === 'error-self'
            ? 'selfReferral'
            : state === 'error-already-referred'
              ? 'other'
              : 'eligibility';

  return {
    ...base,
    step: 'error',
    errorCode,
    walletConnected: true,
  };
}

function claimFailureCode(
  response: Response,
  outcome: string | undefined,
): ProductAnalyticsFailureCode {
  if (response.status === 404 || outcome === 'invalid_link') {
    return 'invalid_link';
  }
  if (outcome === 'slots_full') return 'slots_full';
  if (outcome === 'active_existing_user') return 'existing_user';
  if (outcome === 'self_referral') return 'self_referral';
  if (outcome === 'already_referred') return 'already_referred';
  if (response.status >= 500) return 'server';
  return 'eligibility';
}

export function PermanentReferralClient({
  referralKey,
  qaPreview = null,
}: {
  referralKey: string;
  qaPreview?: PermanentReferralQaPreview | null;
}) {
  const liveWallet = useActiveWallet();
  const { open: openConnectModal } = useConnectModal();
  const { setLanguage: setKitLanguage } = useCurrentLanguage();
  const initialQaSeed = qaPreview ? qaPreviewSeed(qaPreview.state) : null;
  const previewMode = qaPreview !== null;
  const wallet = previewMode
    ? initialQaSeed?.walletConnected
      ? QA_PREVIEW_WALLET
      : null
    : liveWallet;
  const [locale, setLocale] = useState<SupportedLocale>(
    qaPreview?.locale ?? 'en',
  );
  const [languageReady, setLanguageReady] = useState(
    initialQaSeed?.languageReady ?? false,
  );
  const [showLanguageSetup, setShowLanguageSetup] = useState(
    initialQaSeed?.showLanguageSetup ?? true,
  );
  const [step, setStep] = useState<Step>(initialQaSeed?.step ?? 'loading');
  const [errorCode, setErrorCode] = useState<ErrorCode>(
    initialQaSeed?.errorCode ?? 'invalidLink',
  );
  const [entryClass, setEntryClass] = useState<EntryClass>(
    initialQaSeed?.entryClass ?? 'new_user',
  );
  const [claimedInviteCode, setClaimedInviteCode] = useState('');
  const [initialValidationResolved, setInitialValidationResolved] = useState(
    previewMode,
  );
  const t = INVITEE_COPY[locale];
  const newUsersOnly = useContext(PreviewV2);
  const referral = REFERRAL_LINK_COPY[locale];

  useEffect(() => {
    if (qaPreview) {
      const seed = qaPreviewSeed(qaPreview.state);
      const previewLocale = qaPreview.locale ?? 'ko';
      setLocale(previewLocale);
      setLanguageReady(seed.languageReady);
      setShowLanguageSetup(seed.showLanguageSetup);
      setStep(seed.step);
      setErrorCode(seed.errorCode);
      setEntryClass(seed.entryClass);
      setClaimedInviteCode(
        seed.step === 'success' ? 'QA1234' : '',
      );
      setInitialValidationResolved(true);
      document.documentElement.lang = previewLocale;
      return;
    }

    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    } catch {
      // Some privacy-restricted in-app browsers disable localStorage entirely.
      // Continue with the URL or browser language instead of crashing the invite.
    }
    const queryLanguage = new URLSearchParams(window.location.search).get('lang');
    const savedLocale = isLocale(saved) ? saved : null;
    const queryLocale = localeFromLanguageTag(queryLanguage);
    const browserLocale = resolveBrowserLocale(window.navigator.languages, 'en');
    const initialLocale = queryLocale ?? savedLocale ?? browserLocale;

    setLocale(initialLocale);
    // The language control is on every screen, so only ask when nothing tells
    // which language the friend reads.
    setShowLanguageSetup(
      !savedLocale && !queryLocale && !window.navigator.languages.some(localeFromLanguageTag),
    );
    document.documentElement.lang = initialLocale;
    setLanguageReady(true);
  }, [qaPreview?.locale, qaPreview?.state]);

  useEffect(() => {
    if (!previewMode && languageReady) setKitLanguage(locale);
  }, [languageReady, locale, previewMode, setKitLanguage]);

  const saveLocale = (nextLocale: SupportedLocale) => {
    setLocale(nextLocale);
    document.documentElement.lang = nextLocale;

    if (previewMode) {
      return;
    }

    setKitLanguage(nextLocale);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLocale);
    } catch {
      // Keep the selected language in React state for this visit.
    }
    window.dispatchEvent(
      new CustomEvent('veinvite-language-change', { detail: nextLocale }),
    );
  };

  const validateLink = useCallback(async () => {
    if (previewMode) return;

    setStep('loading');
    try {
      // A status lookup is read-only. Retry a single apparent 404 before
      // announcing a permanent link unavailable; an intermittently stale
      // routing/data response must not strand a valid invite.
      const readStatus = async () => {
        const url = `/api/referral-links/${encodeURIComponent(referralKey)}`;
        const response = await takeEarlyInvite(url) ?? await fetch(
          url,
          {
            cache: 'no-store',
            signal: AbortSignal.timeout(REFERRAL_LINK_STATUS_TIMEOUT_MS),
          }
        );
        const data = (await response.json()) as StatusResponse;
        return { response, data };
      };
      let { response, data } = await readStatus();
      if (response.status === 404 || data.outcome === 'invalid_link') {
        ({ response, data } = await readStatus());
      }

      if (response.status === 404 || data.outcome === 'invalid_link') {
        setErrorCode('invalidLink');
        setStep('error');
        return;
      }
      if (data.outcome === 'slots_full') {
        setErrorCode('full');
        setStep('error');
        return;
      }
      if (!response.ok || data.outcome !== 'available') {
        // Link-status/server errors occur before wallet eligibility is checked.
        setErrorCode('linkCheck');
        setStep('error');
        return;
      }
      setStep('landing');
    } catch {
      setErrorCode('linkCheck');
      setStep('error');
    } finally {
      setInitialValidationResolved(true);
    }
  }, [previewMode, referralKey]);

  useEffect(() => {
    if (
      !previewMode &&
      languageReady &&
      !showLanguageSetup
    ) {
      void validateLink();
    }
  }, [
    languageReady,
    previewMode,
    showLanguageSetup,
    validateLink,
  ]);

  const confirmLanguage = () => {
    saveLocale(locale);
    setShowLanguageSetup(false);
    if (previewMode) setStep('landing');
  };

  const openWallet = () => {
    if (previewMode) return;

    reportProductAnalyticsEvent({
      eventName: 'wallet_connect_started',
      flowKey: 'permanent_referral',
    });
    openConnectModal();
  };

  const claimController = useRef<AbortController | null>(null);
  // A wallet that changes mid-claim cancels it. Leave the waiting screen, which nothing else would end.
  useEffect(() => () => {
    if (!claimController.current) return;
    claimController.current.abort();
    claimController.current = null;
    setStep((current) => current === 'checking' ? 'wallet' : current);
  }, [referralKey, wallet]);

  const claim = async () => {
    if (!wallet) {
      setStep('wallet');
      return;
    }

    if (previewMode) {
      setStep('checking');
      return;
    }

    if (claimController.current && !claimController.current.signal.aborted) return;
    const controller = new AbortController();
    claimController.current = controller;
    try {
      reportProductAnalyticsEvent({
        eventName: 'invite_accept_started',
        flowKey: 'permanent_referral',
      });
      setStep('checking');

      let response: Response;
      try {
        response = await claimWithLostAnswerRetry(
          `/api/referral-links/${encodeURIComponent(referralKey)}/claim`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ inviteeAddress: wallet }),
            signal: controller.signal,
          },
          REFERRAL_CLAIM_TIMEOUT_MS,
        );
        if (controller.signal.aborted) return;
      } catch (error) {
        if (controller.signal.aborted) return;
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: error instanceof ClaimBodyUnreadable ? 'malformed_response' : 'network',
          flowKey: 'permanent_referral',
        });
        setErrorCode('eligibility');
        setStep('error');
        return;
      }

      // The provider can stay visibly connected after its verified server
      // session has been cleared or its cookie was not retained. Re-open the
      // existing session gate instead of blaming eligibility or the invite link.
      // Do not claim anything before a fresh wallet signature is verified.
      if (response.status === 401) {
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: 'wallet_auth',
          flowKey: 'permanent_referral',
        });
        setStep('wallet');
        requestInviteWalletSessionRecovery();
        return;
      }

      let data: ClaimResponse;
      try {
        data = (await response.json()) as ClaimResponse;
        if (!data || typeof data !== 'object') throw new Error('Invalid claim response.');
      } catch {
        if (controller.signal.aborted) return;
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: 'malformed_response',
          flowKey: 'permanent_referral',
        });
        setErrorCode('eligibility');
        setStep('error');
        return;
      }

      if (controller.signal.aborted) return;
      if (
        response.ok &&
        data.outcome === 'already_claimed' &&
        data.inviteCode
      ) {
        const resumeUrl = new URL(
          `/i/${data.inviteCode}`,
          window.location.origin,
        );
        resumeUrl.searchParams.set('lang', locale);
        window.location.assign(resumeUrl.toString());
        return;
      }

      if (!response.ok) {
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: claimFailureCode(response, data.outcome),
          flowKey: 'permanent_referral',
        });

        if (response.status === 404 || data.outcome === 'invalid_link') {
          setErrorCode('invalidLink');
        } else if (data.outcome === 'slots_full') {
          setErrorCode('full');
        } else if (data.outcome === 'active_existing_user') {
          setErrorCode('existing');
        } else if (data.outcome === 'self_referral') {
          setErrorCode('selfReferral');
        } else if (data.outcome === 'already_referred') {
          setErrorCode('other');
        } else {
          setErrorCode('eligibility');
        }
        setStep('error');
        return;
      }

      if (
        !data.invite?.code ||
        (data.entryClass !== 'new_user' &&
          data.entryClass !== 'returning_user')
      ) {
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: 'malformed_response',
          flowKey: 'permanent_referral',
        });
        setErrorCode('eligibility');
        setStep('error');
        return;
      }

      reportProductAnalyticsEvent({
        eventName: 'invite_accept_succeeded',
        outcome: 'success',
        flowKey: 'permanent_referral',
        entryClass: data.entryClass,
      });
      setClaimedInviteCode(data.invite.code);
      setEntryClass(data.entryClass);
      setStep('success');
    } finally {
      if (claimController.current === controller) claimController.current = null;
    }
  };

  const continueToMissions = () => {
    if (previewMode || !claimedInviteCode) return;
    const url = new URL(
      `/i/${claimedInviteCode}`,
      window.location.origin,
    );
    url.searchParams.set('lang', locale);
    window.location.assign(url.toString());
  };

  // The missions follow on their own; the button is only the fallback.
  useEffect(() => {
    if (step !== 'success') return;
    const timer = window.setTimeout(continueToMissions, 1_600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, claimedInviteCode]);

  if (!languageReady) {
    return <ReferralStartupSurface />;
  }

  if (showLanguageSetup) {
    return (
      <LanguageSelectV2
        locale={locale}
        onSelect={(next) => setLocale(next)}
        onContinue={confirmLanguage}
      />
    );
  }

  if (!initialValidationResolved) {
    return <ReferralStartupSurface />;
  }

  if (step === 'loading') {
    return (
      <Centered key={step} locale={locale} onLocaleChange={saveLocale}>
        <div className="gx-spin" />
        <h1>{t.checkingTitle}</h1>
      </Centered>
    );
  }

  if (step === 'error') {
    const title = errorCode === 'linkCheck'
      ? t.tryAgain
      : errorCode === 'full'
        ? referral.slotsFullTitle
      : t.errors[errorCode === 'invalidLink'
        ? 'invalidLink'
        : errorCode === 'existing'
          ? 'existing'
          : errorCode === 'selfReferral'
            ? 'selfReferral'
            : errorCode === 'other'
              ? 'other'
              : 'eligibility'];
    const description = errorCode === 'linkCheck'
      ? null
      : errorCode === 'full'
        ? referral.slotsFullHelp
      : errorCode === 'invalidLink'
        ? t.requestNewLink
        : errorCode === 'existing'
          ? newUsersOnly ? newUsersOnlyHelp(locale) : t.existingHelp
          : errorCode === 'selfReferral'
            ? t.selfReferralHelp
            : errorCode === 'other'
              ? t.otherHelp
              : t.tryAgain;

    return (
      <Centered key={step} locale={locale} onLocaleChange={saveLocale}>
        <div className="gx-badge plain">
          <GameIcon name={errorCode === 'full' ? 'clock' : errorCode === 'existing' ? 'friend' : 'cross'} size={48} />
        </div>
        <h1 role="alert">{withoutFinalStop(title)}</h1>
        {description ? <p>{description}</p> : null}
        {errorCode === 'full' || errorCode === 'eligibility' || errorCode === 'invalidLink' || errorCode === 'linkCheck' ? (
          <button
            type="button"
            className="gx-btn"
            onClick={() => void validateLink()}
          >
            {referral.retry}
          </button>
        ) : null}
        <Link className="gx-btn quiet" href="/">{t.home}</Link>
      </Centered>
    );
  }

  if (step === 'checking') {
    return (
      <Centered key={step} locale={locale} onLocaleChange={saveLocale}>
        <div className="gx-spin" />
        <h1>{t.checkingTitle}</h1>
      </Centered>
    );
  }

  if (step === 'wallet') {
    return (
      <GameScreen key={step} locale={locale} onLocaleChange={saveLocale}>
        <WalletStep
          locale={locale}
          wallet={wallet ? shortInviteWalletAddress(wallet) : null}
          connectLabel={t.connectWallet}
          checkLabel={t.checkEligibility}
          onConnect={openWallet}
          onCheck={() => void claim()}
        />
      </GameScreen>
    );
  }

  if (step === 'success') {
    const returning = entryClass === 'returning_user';
    return (
      <Centered key={step} locale={locale} onLocaleChange={saveLocale}>
        <div className="gx-badge gx-pop"><GameIcon name="check" size={58} weight={2.6} /></div>
        <h1>{returning ? t.returningSuccessTitle : t.newSuccessTitle}</h1>
        <StepMap states={['done', 'now', 'later', 'later']} locale={locale} />
        <button
          type="button"
          className="gx-btn"
          onClick={continueToMissions}
        >
          {t.viewMissions}
        </button>
      </Centered>
    );
  }

  return (
    <InviteLandingV2
      locale={locale}
      disabled={false}
      demoMode={false}
      demoOutcome="success"
      onLocaleChange={saveLocale}
      onStart={() => { if (wallet) void claim(); else setStep('wallet'); }}
      onDemoOutcomeChange={() => undefined}
    />
  );
}

function ReferralStartupSurface() {
  return (
    <div
      data-veinvite-referral-client-bootstrap="pending"
      aria-hidden="true"
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        background: 'var(--gx-bg)',
      }}
    >
      <Brand compact />
    </div>
  );
}

function Centered({
  children,
  locale,
  onLocaleChange,
}: {
  children: ReactNode;
  locale: SupportedLocale;
  onLocaleChange: (locale: SupportedLocale) => void;
}) {
  return (
    <GameScreen locale={locale} onLocaleChange={onLocaleChange}>
      <section className="gx-card">{children}</section>
    </GameScreen>
  );
}
