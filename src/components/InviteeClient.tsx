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

import { fetchWithin } from '@/lib/fetchWithin';
import { ClaimBodyUnreadable, claimWithLostAnswerRetry, createProgressReconciler, type ProgressCheck } from '@/lib/memberScreenRecovery';
import { takeEarlyInvite } from '@/lib/invitePagePrefetch';
import { Brand } from './Brand';
import { GameIcon, GameScreen } from './game/GameUi';
import { MissionScreen } from './game/MissionScreen';
import { WalletStep } from './game/WalletStep';
import { InviteLandingV2 } from './InviteLandingV2';
import { LanguageSelectV2 } from './LanguageSelectV2';
import { useActiveWallet } from './WalletControl';
import { INVITEE_COPY } from '@/lib/i18n/inviteeCopy';
import { REFERRAL_LINK_COPY } from '@/lib/i18n/referralLinkCopy';
import {
  LANGUAGE_STORAGE_KEY,
  getLocaleDirection,
  isLocale,
  localeFromLanguageTag,
  resolveBrowserLocale,
  type Locale,
  type SupportedLocale,
} from '@/lib/i18n/locales';
import {
  reportProductAnalyticsEvent,
  type ProductAnalyticsFailureCode,
} from '@/lib/productAnalytics';
import type { InviteRecord } from '@/lib/types';
import { requestInviteWalletSessionRecovery, shortInviteWalletAddress, withoutFinalStop } from '@/lib/inviteClientRecovery';

type Step = 'landing' | 'wallet' | 'checking' | 'missions' | 'error' | 'review';
type EntryClass = 'new_user' | 'returning_user';
type ErrorCode = 'invalidLink' | 'used' | 'eligibility' | 'existing' | 'selfReferral' | 'other' | 'complete';
type ProgressReadMode = 'read' | 'sync';

type InviteProgress = {
  appsCompleted: number;
  appsRequired: number;
  rewardsReceived: number;
  vot3Converted: boolean;
  vot3MinimumAmountWei: string;
  vot3ConversionAmountWei: string | null;
  voteCompleted: boolean;
  uniqueAppIds: string[];
  activationBlock: number | null;
  latestBlock: number | null;
};

type InviteApiResponse = {
  invite?: InviteRecord;
  progress?: InviteProgress;
  outcome?: string;
  entryClass?: EntryClass | 'active_existing_user';
};

class InviteRequestError extends Error {
  readonly status: number;
  readonly outcome: string | undefined;

  constructor(
    status: number,
    outcome?: string,
  ) {
    super(`Invite request failed with status ${status}.`);
    this.name = 'InviteRequestError';
    this.status = status;
    this.outcome = outcome;
  }
}

const DEFAULT_PROGRESS: InviteProgress = {
  appsCompleted: 0,
  appsRequired: 3,
  rewardsReceived: 0,
  vot3Converted: false,
  vot3MinimumAmountWei: '1',
  vot3ConversionAmountWei: null,
  voteCompleted: false,
  uniqueAppIds: [],
  activationBlock: null,
  latestBlock: null,
};

const VEBETTER_APPS_URL = 'https://governance.vebetterdao.org/apps';
const VEBETTER_CONVERSION_URL = 'https://governance.vebetterdao.org/';
const VEBETTER_ALLOCATION_VOTING_URL =
  'https://governance.vebetterdao.org/allocations';
const RESUME_SYNC_COOLDOWN_MS = 5_000;

function resolveInitialInviteStep(
  invite: InviteRecord,
  wallet: string | null,
): Step {
  if (
    !wallet ||
    !invite.inviteeAddress ||
    invite.inviteeAddress.toLowerCase() !== wallet.toLowerCase()
  ) {
    return 'landing';
  }

  if (invite.status === 'UNDER_REVIEW') {
    return 'review';
  }

  if (
    invite.status === 'ACTIVATING' ||
    invite.status === 'COMPLETED'
  ) {
    return 'missions';
  }

  return 'landing';
}

function claimFailureCode(
  response: Response,
  outcome: string | undefined,
): ProductAnalyticsFailureCode {
  if (response.status === 404) return 'invalid_link';
  if (response.status === 409 || outcome === 'already_used') {
    return 'already_used';
  }
  if (outcome === 'active_existing_user') return 'existing_user';
  if (outcome === 'self_referral') return 'self_referral';
  if (outcome === 'already_referred') return 'already_referred';
  if (response.status >= 500) return 'server';
  return 'eligibility';
}

async function readInviteResponse(
  response: Response,
): Promise<InviteApiResponse> {
  let data: InviteApiResponse = {};

  try {
    data = (await response.json()) as InviteApiResponse;
  } catch {
    throw new InviteRequestError(
      response.ok ? 502 : response.status,
    );
  }

  if (!response.ok) {
    throw new InviteRequestError(
      response.status,
      data.outcome,
    );
  }

  if (!data.invite || !data.progress) {
    throw new InviteRequestError(502);
  }

  return data;
}

export function InviteeClient({ code }: { code: string }) {
  const wallet = useActiveWallet();
  const { open: openConnectModal } = useConnectModal();
  const { setLanguage: setKitLanguage } = useCurrentLanguage();

  const [invite, setInvite] = useState<InviteRecord | null>(null);
  const [progress, setProgress] = useState<InviteProgress>(DEFAULT_PROGRESS);
  const [step, setStep] = useState<Step>('landing');
  const [errorCode, setErrorCode] = useState<ErrorCode>('invalidLink');
  const [demoOutcome, setDemoOutcome] = useState<'success' | 'existing' | 'other' | 'review'>('success');
  const [locale, setLocale] = useState<Locale>('en');
  const [languageReady, setLanguageReady] = useState(false);
  const [showLanguageSetup, setShowLanguageSetup] = useState(true);
  const [initialInviteResolved, setInitialInviteResolved] = useState(false);
  const [initialReadFailed, setInitialReadFailed] = useState(false);
  const walletRef = useRef<string | null>(wallet);
  const claimController = useRef<AbortController | null>(null);
  const syncRequest = useRef<(kind?: ProgressCheck) => void>(() => {});
  const [syncState, setSyncState] = useState({ busy: false, failed: false });
  const [claimRetryable, setClaimRetryable] = useState(false);
  // A wallet that changes mid-claim cancels it. Leave the waiting screen, which nothing else would end.
  useEffect(() => () => {
    if (!claimController.current) return;
    claimController.current.abort();
    claimController.current = null;
    setStep((current) => current === 'checking' ? 'wallet' : current);
  }, [code, wallet]);

  walletRef.current = wallet;

  const t = INVITEE_COPY[locale];
  const retryLabel = (REFERRAL_LINK_COPY[locale as SupportedLocale] ?? REFERRAL_LINK_COPY.en).retry;
  const newUsersOnly = useContext(PreviewV2);
  const demoMode = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

  const loadInviteProgress = useCallback(async (
    mode: ProgressReadMode = 'read',
    signal?: AbortSignal,
  ) => {
    try {
      const early = mode === 'read' ? await takeEarlyInvite(`/api/invites/${code}`) : null;
      const earlyData = early ? await readInviteResponse(early).catch(() => null) : null;
      // An answer from before the login may leave out a joined friend's details. Only an invite
      // nobody has joined yet, or one that came with those details, is the same after it.
      if (earlyData?.invite?.status === 'PENDING_ACCEPTANCE' || earlyData?.invite?.inviteeAddress) {
        setInvite(earlyData.invite);
        setProgress(earlyData.progress!);
        return earlyData;
      }
      let response = await fetchWithin(mode === 'sync' ? 15_000 : 10_000, `/api/invites/${code}`, {
        method: mode === 'sync' ? 'POST' : 'GET',
        cache: 'no-store',
        signal,
      });
      if (mode === 'sync' && response.status === 409) {
        // Another device or the vote worker already owns the verifier.
        // A bounded read updates progress without launching another scan.
        response = await fetchWithin(10_000, `/api/invites/${code}`, {
          method: 'GET',
          cache: 'no-store',
          signal,
        });
      }
      const data = await readInviteResponse(response);
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      setInvite(data.invite!);
      setProgress(data.progress!);
      return data;
    } catch (error) {
      console.error('Failed to load invite progress:', error);
      throw error;
    }
  }, [code]);

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    } catch {
      // Private-mode storage restrictions must not block onboarding.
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
  }, []);

  useEffect(() => {
    if (languageReady) setKitLanguage(locale);
  }, [languageReady, locale, setKitLanguage]);

  useEffect(() => {
    let active = true;

    void loadInviteProgress('read')
      .then((data) => {
        if (!active || !data.invite) {
          return;
        }

        setStep(
          resolveInitialInviteStep(
            data.invite,
            walletRef.current,
          ),
        );
        setInitialInviteResolved(true);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }

        // A temporary passive GET failure must not strand an otherwise valid
        // invitation on a Home-only error page. The recovery reloads the
        // same invite URL; GET has no claim, reward, or other side effects.
        setInitialReadFailed(true);
        const status = error instanceof InviteRequestError
          ? error.status
          : null;
        const outcome = error instanceof InviteRequestError
          ? error.outcome
          : undefined;

        // A system-closed ineligible invite keeps its explicit participation
        // result when the old link is reopened. Only a real 404/410 means the
        // invitation is unavailable. Temporary database, throttling, or network
        // failures must not tell the user that a valid invite has expired.
        setErrorCode(
          outcome === 'active_existing_user'
            ? 'existing'
            : status === 404 || status === 410
              ? 'invalidLink'
              : 'eligibility',
        );
        setStep('error');
        setInitialInviteResolved(true);
      });

    return () => {
      active = false;
    };
  }, [loadInviteProgress]);

  useEffect(() => {
    if (!wallet || !invite?.inviteeAddress) return;
    if (invite.inviteeAddress.toLowerCase() !== wallet.toLowerCase()) return;

    if (invite.status === 'UNDER_REVIEW') {
      setStep('review');
      return;
    }

    if (step === 'review' && (invite.status === 'ACTIVATING' || invite.status === 'COMPLETED')) {
      setStep('missions');
      return;
    }

    if (invite.status === 'ACTIVATING' || invite.status === 'COMPLETED') setStep('missions');
  }, [invite, step, wallet]);

  useEffect(() => {
    const controller = new AbortController();
    setSyncState({ busy: false, failed: false });
    syncRequest.current = createProgressReconciler({
      sync: () => loadInviteProgress('sync', controller.signal),
      onState: setSyncState,
      cooldownMs: RESUME_SYNC_COOLDOWN_MS,
      signal: controller.signal,
    });
    return () => controller.abort();
  }, [loadInviteProgress, wallet]);

  useEffect(() => {
    const shouldPollMissions =
      step === 'missions' &&
      invite?.status !== 'COMPLETED' &&
      invite?.status !== 'UNDER_REVIEW';
    const shouldPollReview = step === 'review';
    const shouldRecoverCompleted =
      step === 'missions' &&
      invite?.status === 'COMPLETED' &&
      invite.rewardEligibility !== 'PAID' &&
      invite.rewardEligibility !== 'FORFEITED';

    if (
      !shouldPollMissions &&
      !shouldPollReview &&
      !shouldRecoverCompleted
    ) {
      return;
    }

    // Preserve the existing one-shot recovery even if the page was opened in
    // the background. Active/review polling below is visibility-aware.
    if (shouldRecoverCompleted) {
      syncRequest.current();
      return;
    }

    const reconcile = () => {
      if (document.visibilityState !== 'visible') return;
      syncRequest.current();
    };

    const reconcileOnResume = () => {
      if (document.visibilityState === 'visible') reconcile();
    };

    // Keep the existing low-frequency reconciliation, but refresh once when
    // the user returns from a VeBetterDAO mission. The cooldown and in-flight
    // guard prevent focus/pageshow/visibility events from creating duplicates.
    reconcile();

    const intervalId = window.setInterval(reconcile, 30_000);
    document.addEventListener('visibilitychange', reconcileOnResume);
    window.addEventListener('focus', reconcileOnResume);
    window.addEventListener('pageshow', reconcileOnResume);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', reconcileOnResume);
      window.removeEventListener('focus', reconcileOnResume);
      window.removeEventListener('pageshow', reconcileOnResume);
    };
  }, [
    step,
    invite?.status,
    invite?.rewardEligibility,
    loadInviteProgress,
  ]);

  const saveLocale = (nextLocale: Locale) => {
    setLocale(nextLocale);
    setKitLanguage(nextLocale);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLocale);
    } catch {
      // Keep the selected language in memory if persistence is blocked.
    }
    document.documentElement.lang = nextLocale;
    window.dispatchEvent(new CustomEvent('veinvite-language-change', { detail: nextLocale }));
  };

  const confirmLanguage = () => {
    saveLocale(locale);
    setShowLanguageSetup(false);
  };

  const openWallet = () => {
    reportProductAnalyticsEvent({
      eventName: 'wallet_connect_started',
      flowKey: 'legacy_invite',
    });
    openConnectModal();
  };

  const claim = async () => {
    if (!wallet) {
      setStep('wallet');
      return;
    }

    if (claimController.current && !claimController.current.signal.aborted) return;
    const controller = new AbortController();
    claimController.current = controller;
    setClaimRetryable(false);
    try {
      reportProductAnalyticsEvent({
        eventName: 'invite_accept_started',
        flowKey: 'legacy_invite',
      });
      setStep('checking');

      let response: Response;
      try {
        response = await claimWithLostAnswerRetry(`/api/invites/${code}/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            inviteeAddress: wallet,
            demoOutcome: demoOutcome === 'success' ? undefined : demoOutcome,
          }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
      } catch (error) {
        if (controller.signal.aborted) return;
        setClaimRetryable(true);
        console.error('Failed to claim invite:', error);
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: error instanceof ClaimBodyUnreadable ? 'malformed_response' : 'network',
          flowKey: 'legacy_invite',
        });
        setErrorCode('eligibility');
        setStep('error');
        return;
      }

      if (response.status === 401) {
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: 'wallet_auth',
          flowKey: 'legacy_invite',
        });
        setStep('wallet');
        requestInviteWalletSessionRecovery();
        return;
      }

      let data: InviteApiResponse;
      try {
        data = (await response.json()) as InviteApiResponse;
        if (!data || typeof data !== 'object') throw new Error('Invalid claim response.');
      } catch (error) {
        if (controller.signal.aborted) return;
        setClaimRetryable(true);
        console.error('Failed to parse invite claim response:', error);
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: 'malformed_response',
          flowKey: 'legacy_invite',
        });
        setErrorCode('eligibility');
        setStep('error');
        return;
      }

      if (controller.signal.aborted) return;
      if (response.status === 202 || data.outcome === 'review') {
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_review',
          outcome: 'review',
          flowKey: 'legacy_invite',
        });
        setStep('review');
        return;
      }

      if (!response.ok) {
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: claimFailureCode(response, data.outcome),
          flowKey: 'legacy_invite',
        });
        if (response.status === 404) setErrorCode('invalidLink');
        else if (response.status === 409 || data.outcome === 'already_used') setErrorCode('used');
        else if (data.outcome === 'active_existing_user') setErrorCode('existing');
        else if (data.outcome === 'self_referral') setErrorCode('selfReferral');
        else if (data.outcome === 'already_referred') setErrorCode('other');
        else if (demoOutcome === 'existing') setErrorCode('existing');
        else if (demoOutcome === 'other') setErrorCode('other');
        else { setErrorCode('eligibility'); setClaimRetryable(true); }
        setStep('error');
        return;
      }

      if (
        !data.invite ||
        (data.entryClass !== 'new_user' &&
          data.entryClass !== 'returning_user')
      ) {
        reportProductAnalyticsEvent({
          eventName: 'invite_accept_failed',
          outcome: 'failure',
          failureCode: 'malformed_response',
          flowKey: 'legacy_invite',
        });
        setClaimRetryable(true);
        setErrorCode('eligibility');
        setStep('error');
        return;
      }

      reportProductAnalyticsEvent({
        eventName: 'invite_accept_succeeded',
        outcome: 'success',
        flowKey: 'legacy_invite',
        entryClass: data.entryClass,
      });
      setInvite(data.invite);
      setProgress(DEFAULT_PROGRESS);
      setStep('missions');
    } finally {
      if (claimController.current === controller) claimController.current = null;
    }
  };

  const completeMissions = async () => {
    try {
      const response = await fetch(`/api/invites/${code}/complete`, {
        method: 'POST',
      });
      const data = await response.json();
      if (!response.ok) {
        setErrorCode('complete');
        setStep('error');
        return;
      }
      setInvite(data.invite);
      setProgress({
        ...DEFAULT_PROGRESS,
        appsCompleted: 3,
        rewardsReceived: 3,
        vot3Converted: true,
        vot3ConversionAmountWei: DEFAULT_PROGRESS.vot3MinimumAmountWei,
        voteCompleted: true,
      });
    } catch (error) {
      console.error('Failed to complete demo missions:', error);
      setErrorCode('complete');
      setStep('error');
    }
  };

  if (!languageReady) {
    return <InviteStartupSurface />;
  }

  if (showLanguageSetup) {
    return <LanguageSelectV2 locale={locale} onSelect={setLocale} onContinue={confirmLanguage} />;
  }

  if (!initialInviteResolved) {
    return <InviteStartupSurface />;
  }

  if (step === 'error') {
    return (
      <Centered key={step} locale={locale} onLocaleChange={saveLocale}>
        <div className="gx-badge plain"><GameIcon name="cross" size={48} /></div>
        <h1 role="alert" dir={getLocaleDirection(locale)}>{withoutFinalStop(t.errors[errorCode])}</h1>
        <p>
          {errorCode === 'invalidLink' || errorCode === 'used'
            ? t.requestNewLink
            : errorCode === 'existing'
              ? newUsersOnly ? newUsersOnlyHelp(locale) : t.existingHelp
              : errorCode === 'selfReferral'
                ? t.selfReferralHelp
                : errorCode === 'other'
                  ? t.otherHelp
                  : t.tryAgain}
        </p>
        {initialReadFailed && errorCode === 'eligibility' && (
          <button
            type="button"
            className="gx-btn"
            onClick={() => window.location.reload()}
          >
            {retryLabel}
          </button>
        )}
        {!initialReadFailed && claimRetryable && errorCode === 'eligibility' && (
          <button type="button" className="gx-btn" onClick={() => void claim()}>{retryLabel}</button>
        )}
        <Link className="gx-btn quiet" href="/">{t.home}</Link>
      </Centered>
    );
  }

  if (step === 'review') {
    return (
      <Centered key={step} locale={locale} onLocaleChange={saveLocale}>
        <div className="gx-badge"><GameIcon name="clock" size={52} /></div>
        <h1>{t.reviewTitle}</h1>
        <p>{t.reviewDescription}</p>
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

  if (step === 'missions') {
    const appsCompleted = Math.min(progress.appsCompleted, progress.appsRequired);
    const appsDone = appsCompleted >= progress.appsRequired;
    const firstAppDone = appsCompleted >= 1;
    const conversionDone = progress.vot3Converted;
    const conversionUnlocked = firstAppDone || conversionDone;
    const voteDone = progress.voteCompleted;
    const voteUnlocked = conversionDone || voteDone;
    const completed = appsDone && conversionDone && voteDone;
    const legacyIncomplete =
      invite?.status === 'COMPLETED' && !completed;

    return (
      <GameScreen key={step} locale={locale} onLocaleChange={saveLocale}>
        <MissionScreen
          locale={locale}
          wallet={demoMode ? null : wallet ?? null}
          appsCompleted={appsCompleted}
          appsRequired={progress.appsRequired}
          conversionDone={conversionDone}
          voteDone={voteDone}
          links={{
            apps: appsDone ? undefined : VEBETTER_APPS_URL,
            conversion: !conversionDone && conversionUnlocked ? VEBETTER_CONVERSION_URL : undefined,
            vote: !voteDone && voteUnlocked ? VEBETTER_ALLOCATION_VOTING_URL : undefined,
            moreApps: VEBETTER_APPS_URL,
          }}
          onOpen={(missionKey) => {
            reportProductAnalyticsEvent({
              eventName: 'mission_action_opened',
              missionKey,
              flowKey: 'legacy_invite',
            });
          }}
          onVoted={() => syncRequest.current('vote')}
          syncFailed={syncState.failed}
          syncBusy={syncState.busy}
          onRecheck={() => syncRequest.current('manual')}
        />
        {!completed && demoMode ? (
          <button type="button" className="gx-btn quiet" onClick={() => void completeMissions()}>{t.demoComplete}</button>
        ) : legacyIncomplete ? (
          <p className="gx-extra">{t.errors.complete}</p>
        ) : null}
      </GameScreen>
    );
  }

  return (
    <InviteLandingV2
      locale={locale}
      disabled={!invite}
      demoMode={demoMode}
      demoOutcome={demoOutcome}
      onLocaleChange={saveLocale}
      onStart={() => { if (wallet) void claim(); else setStep('wallet'); }}
      onDemoOutcomeChange={setDemoOutcome}
    />
  );
}

function InviteStartupSurface() {
  return (
    <div
      data-veinvite-invite-client-bootstrap="pending"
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
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}) {
  return (
    <GameScreen locale={locale} onLocaleChange={onLocaleChange}>
      <section className="gx-card">{children}</section>
    </GameScreen>
  );
}
