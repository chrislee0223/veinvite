'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  useConnectModal,
  useWallet,
} from '@vechain/vechain-kit';
import { useWallet as useDappKitWallet } from '@vechain/dapp-kit-react';

import { useWalletActionPending } from '@/components/WalletControl';
import { fetchWalletSessionWithTransientRetry } from '@/lib/walletSessionReadRetry';
import { Brand } from '@/components/Brand';
import { WaitingScreen } from '@/components/WaitingScreen';
import { HeldMissionProgressPanel } from '@/components/HeldMissionProgressPanel';
import { RestrictionReason, TelegramContact } from '@/components/RestrictionReason';
import type { RestrictionCause } from '@/lib/sybil/v2/restrictionCause';
import { SybilAppealForm } from '@/components/SybilAppealForm';
import { RestrictedApprovedRewardClaims } from '@/components/RestrictedApprovedRewardClaims';
import {
  LegalConsentGate,
} from '@/components/LegalConsentGate';
import { earlyAccessIsClear } from '@/lib/homeOwnPanels';
import {
  useLiveWalletRestriction,
} from '@/hooks/useLiveWalletRestriction';
import {
  useWalletAuthentication,
  WalletAuthenticationFailure,
} from '@/hooks/useWalletAuthentication';
import {
  isWalletAuthenticationInProgress,
  WALLET_AUTH_ACTIVITY_EVENT,
  walletSigningSince,
  releaseCancelledWalletAuthenticationAfterDisconnect,
} from '@/lib/walletAuthenticationCoordinator';
import type { InitialLegalConsentStatus } from '@/lib/legalConsent';
import {
  LANGUAGE_STORAGE_KEY,
  isLocale,
  resolveBrowserLocale,
  type Locale,
} from '@/lib/i18n/locales';
import {
  INVITER_HOLD_NOTIFICATION_COPY,
} from '@/lib/i18n/inviterHoldNotificationCopy';
import {
  SECURITY_NOTIFICATION_COPY,
} from '@/lib/i18n/securityNotificationCopy';
import {
  WALLET_SESSION_COPY,
} from '@/lib/i18n/walletSessionCopy';
import {
  WALLET_SWITCH_COPY,
} from '@/lib/i18n/walletSwitchCopy';
import {
  isWalletSessionMismatch,
  markWalletConnectIntent,
  readPersistedDappKitAccount,
  settleExplicitWalletDisconnect,
} from '@/lib/walletConnectionResume';

type VerificationState =
  | 'idle'
  | 'checking'
  | 'slow'
  | 'verified'
  | 'error';

type RestrictionKind =
  | 'BLACKLIST'
  | 'PRE_CLAIM_HOLD'
  | 'POST_PAYOUT_HOLD'
  | 'INVITER_ESCALATION_HOLD';

type RestrictionResponse = {
  authenticated?: boolean;
  restricted?: boolean;
  restrictionKind?: RestrictionKind | null;
  reviewPending?: boolean;
  error?: string;
};

const RESTRICTION_KINDS = new Set<RestrictionKind>([
  'BLACKLIST',
  'PRE_CLAIM_HOLD',
  'POST_PAYOUT_HOLD',
  'INVITER_ESCALATION_HOLD',
]);

export type WalletSessionQaState =
  | 'idle-brand'
  | 'checking-delay'
  | 'checking'
  | 'error'
  | 'wallet-mismatch'
  | 'disconnecting';

export type WalletSessionQaPreview = {
  state: WalletSessionQaState;
  locale: Locale;
};

const SESSION_ERROR_SURFACE_DELAY_MS = 600;
const CONFIRMED_SDK_DISCONNECT_MS = 20_000;
const WALLET_AUTH_SLOW_NOTICE_MS = 45_000;
const SESSION_CLEARED_EVENT =
  'veinvite-wallet-session-cleared';
const WALLET_SESSION_INVALID_EVENT =
  'veinvite-wallet-session-invalid';
const WALLET_SESSION_READY_EVENT =
  'veinvite-wallet-session-ready';

function initialLocale(): Locale {
  if (typeof window === 'undefined') {
    return 'en';
  }

  // Private-mode / hardened WebViews may throw SecurityError on storage.
  // Language is a preference only; never let that block wallet login.
  try {
    const saved = window.localStorage.getItem(
      LANGUAGE_STORAGE_KEY,
    );
    if (isLocale(saved)) {
      return saved;
    }
  } catch {
    // Continue with the browser locale; authentication is unaffected.
  }

  return resolveBrowserLocale(
    window.navigator.languages,
    'en',
  );
}

async function readWalletRestriction(wallet: string): Promise<RestrictionKind | null> {
  const signal = AbortSignal.timeout(15_000);
  // A switch in another tab can replace the cookie between the session GET
  // and this lookup. The server checks ownership before reading restrictions.
  const response = await fetchWalletSessionWithTransientRetry({
    signal,
    fetchSession: () => fetch('/api/auth/restriction', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'include',
      headers: { 'X-VeInvite-Expected-Wallet': wallet },
      signal,
    }),
  });

  let payload: RestrictionResponse;
  try {
    payload = (await response.json()) as RestrictionResponse;
  } catch {
    throw new Error(
      `VeInvite returned an invalid participation response (${response.status}).`,
    );
  }

  if (!response.ok) {
    throw new Error(
      payload.error ||
        'Could not verify VeInvite participation access.',
    );
  }

  if (payload.authenticated !== true) throw new Error('Wallet session unavailable.');
  const kind = payload.restrictionKind;
  if (payload.restricted === false && kind === null) return null;
  if (payload.restricted !== true || !kind || !RESTRICTION_KINDS.has(kind)) {
    throw new Error(
      'VeInvite returned an unknown participation restriction.',
    );
  }

  return kind;
}

function WalletSessionBrandSurface() {
  return (
    <WaitingScreen>
      <Brand compact />
    </WaitingScreen>
  );
}

export function walletRecoveryHint(code: string, locale: 'ko' | 'en') {
  const ko = locale === 'ko';
  switch (code) {
    case 'AUTH_VERIFY_TRANSPORT':
    case 'AUTH_VERIFY_RESPONSE':
      return ko
        ? '서명 후 서버 응답을 확인하지 못했어요. 연결 상태를 확인하고 다시 시도하면 로그인 여부부터 확인해요.'
        : 'The verification response was interrupted. Check your connection and try again. We’ll check your session first.';
    case 'AUTH_SESSION_COOKIE_PERSISTENCE_FAILED':
      return ko
        ? '서명 후 로그인 상태를 확인하지 못했어요. 이 브라우저에서 VeInvite 쿠키를 허용했는지 확인하고 다시 시도해 주세요.'
        : 'We could not confirm your session after signing. Check that this browser allows VeInvite cookies and try again.';
    case 'AUTH_WALLET_PROVIDER':
      return ko
        ? '지갑 계정 정보를 동기화하고 있어요. VeWorld에서 사용할 계정을 확인한 뒤 다시 시도해 주세요.'
        : 'The connected account is still syncing. Check the selected account in VeWorld and try again.';
    default:
      return null;
  }
}

function WalletSessionSurface({
  locale,
  hasError,
  isSlow = false,
  walletMismatch,
  isDisconnecting,
  errorCode = null,
  referenceId = null,
  onRetry,
  onSecondary,
}: {
  locale: Locale;
  hasError: boolean;
  isSlow?: boolean;
  walletMismatch: boolean;
  isDisconnecting: boolean;
  errorCode?: string | null;
  referenceId?: string | null;
  onRetry: () => void;
  onSecondary: () => void;
}) {
  const t = WALLET_SESSION_COPY[locale];
  // A cryptographically rejected certificate should not invite repeated
  // attempts with the same wallet state. Require an explicit wallet reconnect.
  const needsWalletReconnect =
    hasError &&
    (errorCode === 'AUTH_CERTIFICATE_SIGNATURE_INVALID' ||
     errorCode === 'AUTH_CERTIFICATE_SIGNER_MISMATCH' ||
     errorCode === 'AUTH_MESSAGE_SIGNER_MISMATCH' ||
     errorCode === 'AUTH_VERIFY_WALLET_CHANGED');
  const switchT = WALLET_SWITCH_COPY[
    isLocale(locale) ? locale : 'en'
  ];

  const recoveryHint = hasError && errorCode && (locale === 'ko' || locale === 'en')
    ? walletRecoveryHint(errorCode, locale)
    : null;

  return (
    <div
      data-veinvite-wallet-session-gate="interactive"
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        boxSizing: 'border-box',
        padding: '24px',
        background:
          'var(--gx-bg)',
        color: 'var(--gx-ink)',
        textAlign: 'center',
      }}
    >
      <div
        aria-live="polite"
        style={{
          width: 'min(420px, 100%)',
          boxSizing: 'border-box',
          display: 'grid',
          gap: '14px',
          padding: '26px 22px',
          border:
            '1px solid var(--gx-line)',
          borderRadius: '26px',
          background:
            'var(--gx-bg)',
          boxShadow:
            'none',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: '56px',
            height: '56px',
            margin: '0 auto 2px',
            display: 'grid',
            placeItems: 'center',
            borderRadius: '50%',
            border: '2px solid currentColor',
            color: walletMismatch
              ? 'var(--gx-gold-text)'
              : hasError
                ? 'var(--gx-bad)'
                : 'var(--gx-gold-text)',
            fontSize: '1.35rem',
            fontWeight: 900,
          }}
        >
          {walletMismatch
            ? '↔'
            : hasError
              ? '!'
              : isSlow
                ? '…'
                : '✓'}
        </div>

        <strong
          style={{
            fontWeight: 800,
            fontSize: '1.25rem',
            letterSpacing: '-0.02em',
          }}
        >
          {walletMismatch
            ? switchT.title
            : hasError && errorCode === 'AUTH_PARTICIPATION_CHECK'
              ? t.participationErrorTitle
              : hasError
                ? t.errorTitle
                : t.checkingTitle}
        </strong>

        <span
          style={{
            opacity: 0.82,
            lineHeight: 1.55,
            fontSize: '0.92rem',
          }}
        >
          {walletMismatch
            ? switchT.description
            : isSlow
              ? t.slowVerificationDescription
              : needsWalletReconnect
                ? t.certificateSignatureDescription
                : recoveryHint ?? (
                    hasError && errorCode === 'AUTH_RATE_LIMITED'
                      ? t.rateLimitDescription
                      : hasError && errorCode === 'AUTH_VERIFICATION_SLOW'
                        ? t.slowVerificationDescription
                        : hasError && errorCode === 'AUTH_PARTICIPATION_CHECK'
                          ? t.participationErrorDescription
                          : hasError
                            ? t.errorDescription
                            : t.checkingDescription
                  )}
        </span>

        {hasError && !walletMismatch && errorCode ? (
          <span
            data-veinvite-wallet-auth-error-code={errorCode}
            style={{
              fontSize: '0.78rem',
              opacity: 0.72,
              overflowWrap: 'anywhere',
              fontFamily: 'monospace',
            }}
          >
            {errorCode}
            {referenceId ? ` · Ref: ${referenceId}` : ''}
          </span>
        ) : null}

        {!hasError ? (
          <span
            style={{
              opacity: 0.58,
              lineHeight: 1.5,
              fontSize: '0.78rem',
            }}
          >
            {t.checkingSafety}
          </span>
        ) : null}

        <div
          style={{
            display: 'grid',
            gap: '10px',
            marginTop: '4px',
          }}
        >
          {hasError ? (
            needsWalletReconnect ? null : (
            <button
              type="button"
              disabled={isDisconnecting}
              onClick={onRetry}
              style={{
                width: '100%',
                minHeight: '58px',
                padding: '10px 16px',
                borderRadius: '18px',
                border: 0,
                background:
                  'var(--gx-gold)',
                color: 'var(--gx-on-gold)',
                cursor: isDisconnecting
                  ? 'wait'
                  : 'pointer',
                font: 'inherit',
                fontSize: '17px',
                lineHeight: 1.25,
                fontWeight: 800,
                opacity: isDisconnecting ? 0.62 : 1,
              }}
            >
              {walletMismatch
                ? switchT.continueCurrent
                : t.tryAgain}
            </button>
            )
          ) : null}

          <button
            type="button"
            disabled={isDisconnecting}
            onClick={onSecondary}
            style={{
              width: '100%',
              minHeight: '58px',
              padding: '10px 16px',
              borderRadius: '18px',
              border:
                '1px solid var(--gx-edge)',
              background:
                'transparent',
              color: 'var(--gx-ink)',
              cursor: isDisconnecting
                ? 'wait'
                : 'pointer',
              font: 'inherit',
              fontSize: '17px',
              lineHeight: 1.25,
              fontWeight: 800,
              opacity: isDisconnecting ? 0.62 : 1,
            }}
          >
            {walletMismatch
              ? switchT.chooseAnother
              : isDisconnecting
                ? t.disconnectingWallet
                : t.disconnectWallet}
          </button>
        </div>
      </div>
    </div>
  );
}

export function WalletRestrictionSurface({
  locale,
  walletAddress,
  restrictionKind,
  isDisconnecting,
  onChooseAnother,
  onDisconnect,
  previewCause = null,
}: {
  locale: Locale;
  walletAddress: string;
  previewCause?: RestrictionCause | null;
  restrictionKind: RestrictionKind;
  isDisconnecting: boolean;
  onChooseAnother: () => void;
  onDisconnect: () => void;
}) {
  const supportedLocale = isLocale(locale) ? locale : 'en';
  const security = SECURITY_NOTIFICATION_COPY[supportedLocale];
  const inviterHold = INVITER_HOLD_NOTIFICATION_COPY[supportedLocale];
  const session = WALLET_SESSION_COPY[supportedLocale];
  const switchCopy = WALLET_SWITCH_COPY[supportedLocale];
  const permanent = restrictionKind === 'BLACKLIST';
  const inviterHoldActive =
    restrictionKind === 'INVITER_ESCALATION_HOLD';

  return (
    <div
      data-veinvite-wallet-restriction="active"
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        boxSizing: 'border-box',
        padding: '24px',
        background:
          'var(--gx-bg)',
        color: 'var(--gx-ink)',
        textAlign: 'center',
      }}
    >
      <div
        role="alert"
        aria-live="polite"
        style={{
          width: 'min(420px, 100%)',
          boxSizing: 'border-box',
          display: 'grid',
          gap: '14px',
          padding: '26px 22px',
          border: '1px solid var(--gx-line)',
          borderRadius: '26px',
          background: 'var(--gx-bg)',
          boxShadow: 'none',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: '56px',
            height: '56px',
            margin: '0 auto 2px',
            display: 'grid',
            placeItems: 'center',
            borderRadius: '50%',
            background: 'transparent',
            color: 'var(--gx-bad)',
            fontSize: '1.35rem',
            fontWeight: 900,
          }}
        >
          !
        </div>
        <strong
          style={{
            fontWeight: 800,
            fontSize: '1.2rem',
            letterSpacing: '-0.02em',
          }}
        >
          {permanent
            ? security.restrictionTitle
            : inviterHoldActive
              ? inviterHold.title
              : security.reviewTitle}
        </strong>
        <span
          style={{
            opacity: 0.82,
            lineHeight: 1.55,
            fontSize: '0.9rem',
          }}
        >
          {permanent
            ? security.restrictionBody
            : inviterHoldActive
              ? inviterHold.body
              : security.reviewBody}
        </span>
        {permanent ? (
          <RestrictionReason
            key={walletAddress}
            walletAddress={walletAddress}
            locale={supportedLocale}
            preview={previewCause}
          />
        ) : null}
        {permanent ? (
          <RestrictedApprovedRewardClaims
            key={walletAddress}
            locale={supportedLocale}
          />
        ) : null}
        {restrictionKind === 'PRE_CLAIM_HOLD' ? (
          <HeldMissionProgressPanel
            key={walletAddress}
            walletAddress={walletAddress}
            locale={supportedLocale}
          />
        ) : null}
        {(restrictionKind === 'PRE_CLAIM_HOLD' || permanent) ? (
          <SybilAppealForm
            key={walletAddress + restrictionKind}
            walletAddress={walletAddress}
            locale={supportedLocale}
          />
        ) : null}
        {permanent ? <TelegramContact locale={supportedLocale} /> : null}
        <div
          style={{
            display: 'grid',
            gap: '10px',
            marginTop: '4px',
          }}
        >
          <button
            type="button"
            disabled={isDisconnecting}
            onClick={onChooseAnother}
            style={{
              width: '100%',
              minHeight: '58px',
              padding: '10px 16px',
              borderRadius: '18px',
              border: 0,
              background:
                'var(--gx-gold)',
              color: 'var(--gx-on-gold)',
              cursor: isDisconnecting ? 'wait' : 'pointer',
              font: 'inherit',
              fontSize: '17px',
              lineHeight: 1.25,
              fontWeight: 800,
              opacity: isDisconnecting ? 0.62 : 1,
            }}
          >
            {switchCopy.chooseAnother}
          </button>
          <button
            type="button"
            disabled={isDisconnecting}
            onClick={onDisconnect}
            style={{
              width: '100%',
              minHeight: '58px',
              padding: '10px 16px',
              borderRadius: '18px',
              border: '1px solid var(--gx-edge)',
              background: 'transparent',
              color: 'var(--gx-ink)',
              cursor: isDisconnecting ? 'wait' : 'pointer',
              font: 'inherit',
              fontSize: '17px',
              lineHeight: 1.25,
              fontWeight: 800,
              opacity: isDisconnecting ? 0.62 : 1,
            }}
          >
            {isDisconnecting
              ? session.disconnectingWallet
              : session.disconnectWallet}
          </button>
        </div>
      </div>
    </div>
  );
}

export function WalletSessionGate({
  children,
  initialSessionWallet = null,
  initialRestrictionKind = null,
  initialLegalConsentStatus = null,
  qaPreview = null,
}: {
  children: ReactNode;
  initialSessionWallet?: string | null;
  initialRestrictionKind?: RestrictionKind | null;
  initialLegalConsentStatus?: InitialLegalConsentStatus;
  qaPreview?: WalletSessionQaPreview | null;
}) {
  const previewMode = qaPreview !== null;
  const walletActionPending = useWalletActionPending();
  const initialWallet =
    initialSessionWallet?.toLowerCase() ?? null;
  const {
    account,
    connection,
    disconnect,
  } = useWallet();
  const { account: dappKitWallet } = useDappKitWallet();
  const {
    open: openConnectModal,
  } = useConnectModal();
  const walletAddress =
    account?.address?.toLowerCase() ?? null;

  const {
    ensureWalletSession,
    clearWalletSession,
  } = useWalletAuthentication();

  const [state, setState] =
    useState<VerificationState>(
      initialWallet ? 'verified' : 'idle',
    );
  const [errorDetails, setErrorDetails] = useState<{
    code: string;
    referenceId: string | null;
  } | null>(null);
  const [verifiedWallet, setVerifiedWallet] =
    useState<string | null>(initialWallet);
  const [restrictionKind, setRestrictionKind] =
    useState<RestrictionKind | null>(
      initialWallet ? initialRestrictionKind : null,
    );
  const [locale, setLocale] =
    useState<Locale>('en');
  const [isDisconnecting, setIsDisconnecting] =
    useState(false);
  const attemptRef = useRef(0);
  const autoAttemptedWalletRef =
    useRef<string | null>(initialWallet);
  const walletAddressRef =
    useRef<string | null>(walletAddress);
  const providerStateRef = useRef({
    dappWallet: dappKitWallet,
    isLoading: connection?.isLoading ?? true,
    connected: connection?.isConnectedWithDappKit ?? false,
  });
  const pendingErrorTimerRef =
    useRef<number | null>(null);
  const bootReadyDispatchedRef = useRef(false);
  const sessionWalletRef =
    useRef<string | null>(initialWallet);

  useEffect(() => {
    if (previewMode) return;

    setLocale(initialLocale());

    const handleLanguageChange = (
      event: Event,
    ) => {
      const detail =
        (event as CustomEvent<unknown>).detail;

      if (isLocale(detail)) {
        setLocale(detail);
      }
    };

    window.addEventListener(
      'veinvite-language-change',
      handleLanguageChange,
    );

    return () => {
      window.removeEventListener(
        'veinvite-language-change',
        handleLanguageChange,
      );
    };
  }, [previewMode]);

  useEffect(() => {
    if (previewMode) return;

    const handleSessionCleared = () => {
      attemptRef.current += 1;
      autoAttemptedWalletRef.current = null;
      bootReadyDispatchedRef.current = false;
      sessionWalletRef.current = null;
      document
        .querySelector<HTMLElement>(
          '[data-veinvite-session-bootstrap]',
        )
        ?.setAttribute(
          'data-veinvite-session-bootstrap',
          'none',
        );
      if (pendingErrorTimerRef.current !== null) {
        window.clearTimeout(pendingErrorTimerRef.current);
        pendingErrorTimerRef.current = null;
      }
      setVerifiedWallet(null);
      setRestrictionKind(null);
      setState('idle');
    };

    window.addEventListener(
      SESSION_CLEARED_EVENT,
      handleSessionCleared,
    );

    return () => {
      window.removeEventListener(
        SESSION_CLEARED_EVENT,
        handleSessionCleared,
      );
    };
  }, [previewMode]);

  // SDK connection restoration is not proof of logout. Track both providers
  // and the persisted account so background/foreground and reload cannot
  // discard the server session simply because VeChainKit briefly goes null.
  useEffect(() => {
    if (previewMode) return;
    walletAddressRef.current = walletAddress;
    providerStateRef.current = {
      dappWallet: dappKitWallet,
      isLoading: connection?.isLoading ?? true,
      connected: connection?.isConnectedWithDappKit ?? false,
    };
  }, [
    previewMode, walletAddress, dappKitWallet,
    connection?.isLoading, connection?.isConnectedWithDappKit,
  ]);

  useEffect(() => {
    if (previewMode) return;
    let disconnectTimer: number | null = null;
    let disconnectEventAt: number | null = null;
    const armConfirmedDisconnectCheck = () => {
      if (disconnectEventAt === null) return;
      if (disconnectTimer !== null) window.clearTimeout(disconnectTimer);
      // Visibility merely resumes a previously observed real SDK disconnect.
      // It never starts a sign-out without that explicit provider event.
      const remaining = Math.max(
        0, CONFIRMED_SDK_DISCONNECT_MS - (Date.now() - disconnectEventAt),
      );
      disconnectTimer = window.setTimeout(() => {
        disconnectTimer = null;
        if (document.visibilityState !== 'visible') return;
        if (
          walletAddressRef.current ||
          !sessionWalletRef.current ||
          providerStateRef.current.isLoading ||
          providerStateRef.current.connected ||
          providerStateRef.current.dappWallet ||
          readPersistedDappKitAccount() ||
          isWalletAuthenticationInProgress()
        ) {
          disconnectEventAt = null;
          return;
        }
        disconnectEventAt = null;

        const formerWallet = sessionWalletRef.current;
        if (!formerWallet) return;
        // The scoped server gate prevents a delayed disconnect from deleting
        // another tab's newly verified wallet. No wallet state grants access.
        void (async () => {
          try {
            const response = await fetch('/api/auth/session', {
              method: 'GET', credentials: 'include', cache: 'no-store',
            });
            if (!response.ok) return;
            const session = (await response.json()) as {
              authenticated?: boolean; walletAddress?: string;
            };
            if (
              session.authenticated !== true ||
              session.walletAddress?.toLowerCase() !== formerWallet ||
              walletAddressRef.current ||
              providerStateRef.current.dappWallet ||
              providerStateRef.current.isLoading ||
              readPersistedDappKitAccount()
            ) return;

            const cleared = await fetch('/api/auth/session', {
              method: 'DELETE', credentials: 'include',
              headers: { 'X-VeInvite-Session-Handoff-Wallet': formerWallet },
            });
            if (cleared.ok && !walletAddressRef.current) {
              window.dispatchEvent(new Event(SESSION_CLEARED_EVENT));
            }
          } catch {
            // A failed network check must never sign out a recoverable wallet.
          }
        })();
      }, remaining);
    };
    const handleWalletDisconnected = () => {
      disconnectEventAt = Date.now();
      armConfirmedDisconnectCheck();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        armConfirmedDisconnectCheck();
      }
    };
    window.addEventListener('wallet_disconnected', handleWalletDisconnected);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('wallet_disconnected', handleWalletDisconnected);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (disconnectTimer !== null) window.clearTimeout(disconnectTimer);
    };
  }, [previewMode]);

  useEffect(() => {
    if (previewMode) return;
    return () => {
      if (pendingErrorTimerRef.current !== null) {
        window.clearTimeout(pendingErrorTimerRef.current);
        pendingErrorTimerRef.current = null;
      }
    };
  }, [previewMode]);

  const verify = useCallback(async () => {
    if (previewMode || !walletAddress) {
      return;
    }

    if (pendingErrorTimerRef.current !== null) {
      window.clearTimeout(pendingErrorTimerRef.current);
      pendingErrorTimerRef.current = null;
    }

    const attempt = attemptRef.current + 1;
    attemptRef.current = attempt;

    setErrorDetails(null);
    setState('checking');

    let checkingParticipation = false;
    // Do not cancel a still-open VeWorld signing prompt to show this status.
    // The global coordinator remains the authority for deduplicating retries.
    const slowNotice = window.setTimeout(() => {
      if (attemptRef.current !== attempt) return;
      if (checkingParticipation) {
        // A slow participation lookup is NOT a wallet signing prompt.
        // Retain its existing recoverable error surface instead of leaving
        // the verified wallet hidden behind a perpetual loading screen.
        setErrorDetails({ code: 'AUTH_PARTICIPATION_CHECK', referenceId: null });
        setState('error');
        return;
      }
      const since = walletSigningSince(walletAddress);
      if (since !== undefined && Date.now() - since >= WALLET_AUTH_SLOW_NOTICE_MS) {
        setErrorDetails(null);
        setState('slow');
      }
    }, WALLET_AUTH_SLOW_NOTICE_MS);

    let signingNotice: number | undefined;
    const updateSigningNotice = () => {
      window.clearTimeout(signingNotice);
      if (attemptRef.current !== attempt || checkingParticipation) return;
      const since = walletSigningSince(walletAddress);
      if (since === undefined) {
        setState((current) => current === 'slow' ? 'checking' : current);
        return;
      }
      signingNotice = window.setTimeout(() => {
        if (attemptRef.current === attempt && walletSigningSince(walletAddress) === since) {
          setErrorDetails(null);
          setState('slow');
        }
      }, Math.max(0, WALLET_AUTH_SLOW_NOTICE_MS - (Date.now() - since)));
    };
    window.addEventListener(WALLET_AUTH_ACTIVITY_EVENT, updateSigningNotice);
    updateSigningNotice();

    try {
      await ensureWalletSession(walletAddress);
      checkingParticipation = true;
      const activeRestriction = await earlyAccessIsClear(walletAddress)
        ? null
        : await readWalletRestriction(walletAddress);

      if (attemptRef.current !== attempt) {
        return;
      }

      sessionWalletRef.current = walletAddress;
      setRestrictionKind(activeRestriction);
      setVerifiedWallet(walletAddress);
      setState('verified');
      setErrorDetails(null);
      bootReadyDispatchedRef.current = true;
      window.dispatchEvent(
        new Event(WALLET_SESSION_READY_EVENT),
      );
    } catch (error) {
      if (attemptRef.current !== attempt) {
        return;
      }

      console.error(
        'VeInvite wallet access check failed:',
        error,
      );

      setVerifiedWallet(null);
      setRestrictionKind(null);
      setErrorDetails(
        checkingParticipation
          ? { code: 'AUTH_PARTICIPATION_CHECK', referenceId: null }
          : error instanceof WalletAuthenticationFailure
            ? { code: error.code, referenceId: error.referenceId }
            : { code: 'AUTH_GATE_UNEXPECTED_FAILURE', referenceId: null },
      );
      pendingErrorTimerRef.current = window.setTimeout(() => {
        pendingErrorTimerRef.current = null;

        if (attemptRef.current !== attempt) {
          return;
        }

        setState('error');
      }, SESSION_ERROR_SURFACE_DELAY_MS);
    } finally {
      window.clearTimeout(slowNotice);
      window.clearTimeout(signingNotice);
      window.removeEventListener(WALLET_AUTH_ACTIVITY_EVENT, updateSigningNotice);
    }
  }, [
    ensureWalletSession,
    previewMode,
    walletAddress,
  ]);

  const retryVerification = useCallback(async () => {
    if (previewMode || !walletAddress || isDisconnecting) {
      return;
    }

    const sessionWallet = sessionWalletRef.current;

    if (
      errorDetails?.code === 'AUTH_SESSION_WALLET_MISMATCH' ||
      isWalletSessionMismatch(
        sessionWallet,
        walletAddress,
      )
    ) {
      setIsDisconnecting(true);

      try {
        await clearWalletSession();
        autoAttemptedWalletRef.current = walletAddress;
        await verify();
      } catch (error) {
        console.error(
          'Failed to switch VeInvite verification to the connected wallet:',
          error,
        );
        setState('error');
      } finally {
        setIsDisconnecting(false);
      }
      return;
    }

    await verify();
  }, [
    clearWalletSession,
    errorDetails?.code,
    isDisconnecting,
    previewMode,
    verify,
    walletAddress,
  ]);

  useEffect(() => {
    if (previewMode) return;

    const handleInvalidWalletSession = () => {
      attemptRef.current += 1;
      autoAttemptedWalletRef.current = null;
      bootReadyDispatchedRef.current = false;
      sessionWalletRef.current = null;
      setVerifiedWallet(null);
      setRestrictionKind(null);

      if (!walletAddress) {
        setState('idle');
        return;
      }

      autoAttemptedWalletRef.current = walletAddress;
      void verify();
    };

    window.addEventListener(
      WALLET_SESSION_INVALID_EVENT,
      handleInvalidWalletSession,
    );

    return () => {
      window.removeEventListener(
        WALLET_SESSION_INVALID_EVENT,
        handleInvalidWalletSession,
      );
    };
  }, [previewMode, verify, walletAddress]);

  useEffect(() => {
    if (previewMode) return;

    if (
      bootReadyDispatchedRef.current ||
      !initialWallet ||
      walletAddress !== initialWallet ||
      state !== 'verified' ||
      verifiedWallet !== initialWallet
    ) {
      return;
    }

    sessionWalletRef.current = initialWallet;
    bootReadyDispatchedRef.current = true;
    window.dispatchEvent(
      new Event(WALLET_SESSION_READY_EVENT),
    );
  }, [
    initialWallet,
    previewMode,
    state,
    verifiedWallet,
    walletAddress,
  ]);

  const refreshWalletRestriction = useCallback(async () => {
    if (!walletAddress) throw new Error('Wallet disconnected.');
    return readWalletRestriction(walletAddress);
  }, [walletAddress]);

  useLiveWalletRestriction<RestrictionKind>({
    enabled:
      !previewMode &&
      state === 'verified' &&
      Boolean(verifiedWallet) &&
      walletAddress === verifiedWallet,
    walletAddress,
    verifiedWallet,
    walletAddressRef,
    sessionWalletRef,
    readRestriction: refreshWalletRestriction,
    setRestrictionKind,
  });

  const disconnectFromVerification =
    useCallback(async () => {
      if (previewMode || isDisconnecting) {
        return;
      }

      setIsDisconnecting(true);

      try {
        await clearWalletSession();
      } catch (error) {
        console.error(
          'Failed to clear VeInvite wallet session from verification screen:',
          error,
        );
        setState('error');
        setIsDisconnecting(false);
        return;
      }

      const previousWallet = walletAddressRef.current;

      try {
        await disconnect();
        const released =
          await settleExplicitWalletDisconnect({
            previousWallet,
            readCurrentWallet: () =>
              walletAddressRef.current,
          });

        if (!released) {
          throw new Error(
            'Wallet disconnect did not finish.',
          );
        }

        releaseCancelledWalletAuthenticationAfterDisconnect();
        setState('idle');
      } catch (error) {
        console.error(
          'Failed to disconnect wallet from verification screen:',
          error,
        );
        setState('error');
      } finally {
        setIsDisconnecting(false);
      }
    }, [
      clearWalletSession,
      disconnect,
      isDisconnecting,
      previewMode,
    ]);

  const chooseAnotherWallet =
    useCallback(async () => {
      if (previewMode || isDisconnecting) {
        return;
      }

      setIsDisconnecting(true);

      try {
        await clearWalletSession();
      } catch (error) {
        console.error(
          'Failed to clear VeInvite session before choosing another wallet:',
          error,
        );
        setState('error');
        setIsDisconnecting(false);
        return;
      }

      const previousWallet = walletAddressRef.current;

      try {
        await disconnect();
        const released =
          await settleExplicitWalletDisconnect({
            previousWallet,
            readCurrentWallet: () =>
              walletAddressRef.current,
          });

        if (!released) {
          throw new Error(
            'Wallet disconnect did not finish.',
          );
        }

        releaseCancelledWalletAuthenticationAfterDisconnect();
        markWalletConnectIntent();
        openConnectModal();
        setState('idle');
      } catch (error) {
        console.error(
          'Failed to open another wallet from verification screen:',
          error,
        );
        setState('error');
      } finally {
        setIsDisconnecting(false);
      }
    }, [
      clearWalletSession,
      disconnect,
      isDisconnecting,
      openConnectModal,
      previewMode,
    ]);

  useEffect(() => {
    if (previewMode || !walletAddress || walletActionPending || isDisconnecting) {
      return;
    }

    if (
      autoAttemptedWalletRef.current ===
      walletAddress
    ) {
      return;
    }

    autoAttemptedWalletRef.current =
      walletAddress;
    setVerifiedWallet(null);
    setRestrictionKind(null);
    void verify();
  }, [
    previewMode,
    walletAddress,
    walletActionPending,
    isDisconnecting,
    verify,
  ]);

  if (qaPreview) {
    if (
      qaPreview.state === 'idle-brand' ||
      qaPreview.state === 'checking-delay' ||
      qaPreview.state === 'checking'
    ) {
      return <WalletSessionBrandSurface />;
    }

    const previewMismatch =
      qaPreview.state === 'wallet-mismatch';
    const previewDisconnecting =
      qaPreview.state === 'disconnecting';

    return (
      <WalletSessionSurface
        locale={qaPreview.locale}
        hasError
        walletMismatch={previewMismatch}
        isDisconnecting={previewDisconnecting}
        onRetry={() => {}}
        onSecondary={() => {}}
      />
    );
  }

  if (!walletAddress) {
    // VeWorld can briefly clear the provider account while returning from a
    // signing surface even though the verified browser session is still valid.
    // Never expose the logged-out Home/connect screen during that provider
    // wobble. An explicit or confirmed disconnect clears these refs first and
    // then falls through to the normal disconnected Home.
    if (
      sessionWalletRef.current ||
      verifiedWallet ||
      state === 'checking' ||
      state === 'slow' ||
      state === 'verified'
    ) {
      return <WalletSessionBrandSurface />;
    }

    return children;
  }

  if (
    state === 'verified' &&
    verifiedWallet === walletAddress &&
    restrictionKind
  ) {
    return (
      <WalletRestrictionSurface
        locale={locale}
        walletAddress={verifiedWallet}
        restrictionKind={restrictionKind}
        isDisconnecting={isDisconnecting}
        onChooseAnother={() => {
          void chooseAnotherWallet();
        }}
        onDisconnect={() => {
          void disconnectFromVerification();
        }}
      />
    );
  }

  if (
    state === 'verified' &&
    verifiedWallet === walletAddress
  ) {
    return (
      <LegalConsentGate
        walletAddress={walletAddress}
        locale={locale}
        onDisconnect={disconnectFromVerification}
        isDisconnecting={isDisconnecting}
        initialConsentStatus={
          walletAddress === initialWallet
            ? initialLegalConsentStatus
            : null
        }
      >
        {children}
      </LegalConsentGate>
    );
  }

  // VeWorld can expose the newly selected wallet before React has had a chance
  // to re-arm verification for it. If the server bootstrap still says wallet A
  // is verified while VeWorld already reports wallet B, keep that transient
  // first frame on the neutral brand surface instead of flashing checking copy.
  if (
    state === 'verified' &&
    verifiedWallet !== walletAddress
  ) {
    return <WalletSessionBrandSurface />;
  }

  // Ownership verification is intentionally visually silent. Keep the stable
  // VeInvite brand screen in place while session checks and the wallet signing
  // prompt run; only a confirmed error or wallet mismatch replaces it.
  if (state === 'idle' || state === 'checking') {
    return <WalletSessionBrandSurface />;
  }

  const hasError = state === 'error';
  const isSlow = state === 'slow';
  const walletMismatch =
    hasError &&
    (errorDetails?.code === 'AUTH_SESSION_WALLET_MISMATCH' ||
     isWalletSessionMismatch(
       sessionWalletRef.current,
       walletAddress,
     ));

  return (
    <WalletSessionSurface
      locale={locale}
      hasError={hasError}
      isSlow={isSlow}
      walletMismatch={walletMismatch}
      isDisconnecting={isDisconnecting}
      errorCode={errorDetails?.code}
      referenceId={errorDetails?.referenceId}
      onRetry={() => {
        void retryVerification();
      }}
      onSecondary={() => {
        if (walletMismatch) {
          void chooseAnotherWallet();
        } else {
          void disconnectFromVerification();
        }
      }}
    />
  );
}