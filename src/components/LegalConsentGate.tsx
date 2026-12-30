'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';

import { Brand } from './Brand';
import { FairPlayNotice } from './FairPlayNotice';
import { WaitingScreen } from './WaitingScreen';
import { PreviewV2 } from './PreviewV2';
import {
  LEGAL_CONSENT_COPY,
} from '@/lib/i18n/legalConsentCopy';
import type { Locale } from '@/lib/i18n/locales';
import { fetchWithin } from '@/lib/fetchWithin';
import { earlyConsentIsGiven } from '@/lib/homeOwnPanels';
import { clearScreenStill } from '@/lib/screenStill';
import { termsChangedCopy } from '@/lib/i18n/termsChangedCopy';
import type { InitialLegalConsentStatus } from '@/lib/legalConsent';
import {
  CURRENT_PRIVACY_VERSION,
  LEGACY_LEGAL_STORAGE_KEY,
  LEGAL_CONSENT_INTENT,
  termsVersion,
  type LegalConsentSource,
} from '@/lib/legalConsent';

type GateState =
  | 'checking'
  | 'required'
  | 'accepted'
  | 'error';

export type LegalConsentQaState =
  | 'checking'
  | 'required'
  | 'accepting'
  | 'error';

export type LegalConsentQaPreview = {
  state: LegalConsentQaState;
  locale: Locale;
};

type ConsentResponse = {
  accepted?: boolean;
  walletAddress?: string;
  error?: string;
};

type LegacyAgreement = {
  walletAddress?: unknown;
  url?: unknown;
  version?: unknown;
  required?: unknown;
};

type Props = {
  children: ReactNode;
  walletAddress: string;
  locale: Locale;
  onDisconnect: () => Promise<void>;
  isDisconnecting: boolean;
  initialConsentStatus?: InitialLegalConsentStatus;
  qaPreview?: LegalConsentQaPreview | null;
};

const LEGAL_CONSENT_EXIT_FALLBACK_MS = 260;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  return (
    window.matchMedia?.(
      '(prefers-reduced-motion: reduce)',
    ).matches ?? false
  );
}

async function readConsentResponse(
  response: Response,
): Promise<ConsentResponse> {
  try {
    return (
      await response.json()
    ) as ConsentResponse;
  } catch {
    throw new Error(
      `VeInvite returned an invalid consent response (${response.status}).`,
    );
  }
}

function legacyAgreementMatches(
  value: LegacyAgreement,
  walletAddress: string,
  pathname: '/terms' | '/privacy',
  version: number,
): boolean {
  if (
    typeof value.walletAddress !== 'string' ||
    value.walletAddress.toLowerCase() !==
      walletAddress.toLowerCase() ||
    typeof value.url !== 'string' ||
    value.version !== version ||
    value.required !== true
  ) {
    return false;
  }

  try {
    return (
      new URL(
        value.url,
        window.location.origin,
      ).pathname === pathname
    );
  } catch {
    return false;
  }
}

function hasLegacyCurrentConsent(
  walletAddress: string,
  currentTerms: number,
): boolean {
  try {
    const raw = window.localStorage.getItem(
      LEGACY_LEGAL_STORAGE_KEY,
    );

    if (!raw) {
      return false;
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return false;
    }

    const agreements = parsed.filter(
      (value): value is LegacyAgreement =>
        typeof value === 'object' &&
        value !== null,
    );

    const termsAccepted = agreements.some(
      (agreement) =>
        legacyAgreementMatches(
          agreement,
          walletAddress,
          '/terms',
          currentTerms,
        ),
    );
    const privacyAccepted = agreements.some(
      (agreement) =>
        legacyAgreementMatches(
          agreement,
          walletAddress,
          '/privacy',
          CURRENT_PRIVACY_VERSION,
        ),
    );

    return termsAccepted && privacyAccepted;
  } catch (error) {
    console.warn(
      'Could not migrate legacy VeInvite legal consent:',
      error,
    );
    return false;
  }
}

function LegalConsentCheckingSurface() {
  return (
    <WaitingScreen>
      <Brand compact />
    </WaitingScreen>
  );
}

export function LegalConsentSurface({
  locale,
  state,
  isAccepting,
  isDisconnecting,
  isExiting,
  onAccept,
  onRetry,
  onDisconnect,
  onExitComplete,
}: {
  locale: Locale;
  state: 'required' | 'error';
  isAccepting: boolean;
  isDisconnecting: boolean;
  isExiting: boolean;
  onAccept: () => void;
  onRetry: () => void;
  onDisconnect: () => void;
  onExitComplete: () => void;
}) {
  const t = LEGAL_CONSENT_COPY[locale];
  const termsChanged = useContext(PreviewV2);
  const failed = state === 'error';
  const busy =
    isAccepting || isDisconnecting || isExiting;

  return (
    <div
      className="veinviteLegalConsentBackdrop"
      data-veinvite-legal-consent-gate="interactive"
      data-exiting={isExiting ? 'true' : 'false'}
      onTransitionEnd={(event) => {
        if (
          isExiting &&
          event.target === event.currentTarget &&
          event.propertyName === 'opacity'
        ) {
          onExitComplete();
        }
      }}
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
        className="veinviteLegalConsentPanel"
        role={state === 'required' ? 'dialog' : undefined}
        aria-modal={state === 'required' ? true : undefined}
        aria-live="polite"
        style={{
          width: 'min(430px, 100%)',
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
            color: failed
              ? 'var(--gx-bad)'
              : 'var(--gx-gold-text)',
            fontSize: '1.3rem',
            fontWeight: 900,
          }}
        >
          {failed ? '!' : '✓'}
        </div>

        <strong
          style={{
            fontWeight: 800,
            fontSize: '1.22rem',
            letterSpacing: '-0.02em',
          }}
        >
          {failed
            ? t.errorTitle
            : t.title}
        </strong>

        <span
          style={{
            opacity: 0.82,
            lineHeight: 1.55,
            fontSize: '0.92rem',
          }}
        >
          {failed
            ? t.errorDescription
            : <>{termsChanged && <>{termsChangedCopy(locale)}<br /></>}{t.description}</>}
        </span>

        {state === 'required' ? (
          <div
            style={{
              // Two equal buttons, or one per row where a long name needs it.
              display: 'flex',
              flexWrap: 'wrap',
              gap: '10px',
              marginTop: '2px',
            }}
          >
            <a
              href="/terms"
              style={{
                flex: '1 1 calc(50% - 5px)',
                minWidth: 'min-content',
                boxSizing: 'border-box',
                paddingInline: '10px',
                minHeight: '44px',
                display: 'grid',
                placeItems: 'center',
                textAlign: 'center',
                borderRadius: '14px',
                border:
                  '1px solid var(--gx-line)',
                background:
                  'transparent',
                color: 'var(--gx-ink)',
                textDecoration: 'none',
                fontSize: '14px',
                fontWeight: 700,
              }}
            >
              {t.terms}
            </a>
            <a
              href="/privacy"
              style={{
                flex: '1 1 calc(50% - 5px)',
                minWidth: 'min-content',
                boxSizing: 'border-box',
                paddingInline: '10px',
                minHeight: '44px',
                display: 'grid',
                placeItems: 'center',
                textAlign: 'center',
                borderRadius: '14px',
                border:
                  '1px solid var(--gx-line)',
                background:
                  'transparent',
                color: 'var(--gx-ink)',
                textDecoration: 'none',
                fontSize: '14px',
                fontWeight: 700,
              }}
            >
              {t.privacy}
            </a>
          </div>
        ) : null}

        <div
          style={{
            display: 'grid',
            gap: '10px',
            marginTop: '4px',
          }}
        >
          {state === 'required' ? (
            <button
              type="button"
              disabled={busy}
              onClick={onAccept}
              style={{
                width: '100%',
                minHeight: '58px',
                padding: '10px 16px',
                borderRadius: '18px',
                border: 0,
                background:
                  'var(--gx-gold)',
                color: 'var(--gx-on-gold)',
                cursor: busy
                  ? 'wait'
                  : 'pointer',
                font: 'inherit',
                fontSize: '17px',
                lineHeight: 1.25,
                fontWeight: 800,
                opacity: busy ? 0.62 : 1,
              }}
            >
              {isAccepting
                ? t.accepting
                : t.acceptAll}
            </button>
          ) : null}

          {failed ? (
            <button
              type="button"
              disabled={busy}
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
                cursor: busy
                  ? 'wait'
                  : 'pointer',
                font: 'inherit',
                fontSize: '17px',
                lineHeight: 1.25,
                fontWeight: 800,
                opacity: busy ? 0.62 : 1,
              }}
            >
              {t.tryAgain}
            </button>
          ) : null}

          <button
            type="button"
            disabled={busy}
            onClick={onDisconnect}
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
              cursor: busy
                ? 'wait'
                : 'pointer',
              font: 'inherit',
              fontSize: '17px',
              lineHeight: 1.25,
              fontWeight: 800,
              opacity: busy ? 0.62 : 1,
            }}
          >
            {isDisconnecting
              ? t.disconnectingWallet
              : t.disconnectWallet}
          </button>
        </div>
      </div>

      <style>{`
        @keyframes veinviteLegalConsentBackdropIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes veinviteLegalConsentPanelIn {
          from {
            opacity: 0;
            transform: translate3d(0, 12px, 0) scale(.975);
          }
          to {
            opacity: 1;
            transform: translate3d(0, 0, 0) scale(1);
          }
        }
        .veinviteLegalConsentBackdrop {
          opacity: 1;
          animation:
            veinviteLegalConsentBackdropIn 210ms ease-out both;
        }
        .veinviteLegalConsentPanel {
          opacity: 1;
          transform: translate3d(0, 0, 0) scale(1);
          transform-origin: center;
          animation:
            veinviteLegalConsentPanelIn 220ms cubic-bezier(.22,.8,.24,1) both;
        }
        .veinviteLegalConsentBackdrop[data-exiting="true"] {
          opacity: 0;
          animation: none;
          pointer-events: none;
          transition: opacity 140ms ease-out;
        }
        .veinviteLegalConsentBackdrop[data-exiting="true"]
          .veinviteLegalConsentPanel {
          opacity: 0;
          transform: translate3d(0, 4px, 0) scale(.985);
          animation: none;
          transition:
            opacity 140ms ease-out,
            transform 140ms cubic-bezier(.22,.8,.24,1);
        }
        @media (prefers-reduced-motion: reduce) {
          .veinviteLegalConsentBackdrop,
          .veinviteLegalConsentPanel {
            animation: none !important;
            transition: none !important;
          }
          .veinviteLegalConsentPanel {
            transform: none !important;
          }
        }
      `}</style>
    </div>
  );
}

export function LegalConsentGate({
  children,
  walletAddress,
  locale,
  onDisconnect,
  isDisconnecting,
  initialConsentStatus = null,
  qaPreview = null,
}: Props) {
  const previewMode = qaPreview !== null;
  const currentTerms = termsVersion(useContext(PreviewV2));
  const [state, setState] =
    useState<GateState>('checking');
  const [isAccepting, setIsAccepting] =
    useState(false);
  const [isExiting, setIsExiting] =
    useState(false);
  const [reloadToken, setReloadToken] =
    useState(0);

  const recordConsent = useCallback(
    async (
      source: LegalConsentSource,
    ) => {
      if (previewMode) return;

      const response = await fetchWithin(
        20000,
        '/api/legal/consent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          cache: 'no-store',
          body: JSON.stringify({
            intent: LEGAL_CONSENT_INTENT,
            source,
            termsVersion: currentTerms,
          }),
        },
      );
      if (response.status === 409) {
        // The Terms changed after this page was opened: show the current ones.
        window.location.reload();
      }
      const result =
        await readConsentResponse(response);

      if (
        !response.ok ||
        result.accepted !== true ||
        result.walletAddress
          ?.toLowerCase() !==
          walletAddress.toLowerCase()
      ) {
        throw new Error(
          result.error ||
            'Legal consent was not saved.',
        );
      }
    },
    [currentTerms, previewMode, walletAddress],
  );

  useEffect(() => {
    if (previewMode) return;

    let active = true;
    const controller =
      new AbortController();

    const resolveMissingConsent = async () => {
      if (
        hasLegacyCurrentConsent(
          walletAddress,
          currentTerms,
        )
      ) {
        await recordConsent(
          'legacy-local-storage',
        );

        if (active) {
          setState('accepted');
        }
        return;
      }

      setState('required');
    };

    const load = async () => {
      setIsExiting(false);

      if (initialConsentStatus === 'accepted') {
        setState('accepted');
        return;
      }

      setState('checking');

      try {
        if (initialConsentStatus === 'missing') {
          await resolveMissingConsent();
          return;
        }

        if (await earlyConsentIsGiven(walletAddress)) {
          if (active) setState('accepted');
          return;
        }

        const response = await fetchWithin(
          20000,
          '/api/legal/consent',
          {
            method: 'GET',
            cache: 'no-store',
            signal: controller.signal,
          },
        );
        const result =
          await readConsentResponse(response);

        if (!active) {
          return;
        }

        if (!response.ok) {
          throw new Error(
            result.error ||
              'Legal consent could not be checked.',
          );
        }

        if (
          result.walletAddress &&
          result.walletAddress.toLowerCase() !==
            walletAddress.toLowerCase()
        ) {
          throw new Error(
            'Wallet session changed while checking legal consent.',
          );
        }

        if (result.accepted) {
          setState('accepted');
          return;
        }

        await resolveMissingConsent();
      } catch (error) {
        // Leaving this screen also aborts the request. A request that got no
        // answer in time must reach the error state instead.
        if (!active) {
          return;
        }

        console.error(
          'Failed to resolve VeInvite legal consent:',
          error,
        );
        setState('error');
      }
    };

    void load();

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    currentTerms,
    initialConsentStatus,
    previewMode,
    recordConsent,
    reloadToken,
    walletAddress,
  ]);

  // The live screen is back; an old picture must never stand in for another wallet.
  useEffect(() => {
    if (state === 'accepted') clearScreenStill();
  }, [state]);

  const completeAcceptedTransition =
    useCallback(() => {
      setIsExiting(false);
      setState('accepted');
    }, []);

  useEffect(() => {
    if (previewMode || !isExiting) {
      return;
    }

    if (prefersReducedMotion()) {
      completeAcceptedTransition();
      return;
    }

    const timeoutId = window.setTimeout(
      completeAcceptedTransition,
      LEGAL_CONSENT_EXIT_FALLBACK_MS,
    );

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [
    completeAcceptedTransition,
    isExiting,
    previewMode,
  ]);

  const acceptCurrentDocuments =
    useCallback(async () => {
      if (previewMode || isAccepting || isExiting) {
        return;
      }

      setIsAccepting(true);

      try {
        await recordConsent('ui');
        setIsExiting(true);
      } catch (error) {
        console.error(
          'Failed to accept VeInvite legal documents:',
          error,
        );
        setState('error');
      } finally {
        setIsAccepting(false);
      }
    }, [
      isAccepting,
      isExiting,
      previewMode,
      recordConsent,
    ]);

  if (qaPreview) {
    if (qaPreview.state === 'checking') {
      return <LegalConsentCheckingSurface />;
    }

    const previewState =
      qaPreview.state === 'error'
        ? 'error'
        : 'required';

    return (
      <LegalConsentSurface
        locale={qaPreview.locale}
        state={previewState}
        isAccepting={qaPreview.state === 'accepting'}
        isDisconnecting={false}
        isExiting={false}
        onAccept={() => {}}
        onRetry={() => {}}
        onDisconnect={() => {}}
        onExitComplete={() => {}}
      />
    );
  }

  if (state === 'accepted') {
    return <>{children}<FairPlayNotice locale={locale} /></>;
  }

  if (state === 'checking') {
    return <LegalConsentCheckingSurface />;
  }

  return (
    <LegalConsentSurface
      locale={locale}
      state={state}
      isAccepting={isAccepting}
      isDisconnecting={isDisconnecting}
      isExiting={isExiting}
      onAccept={() => {
        void acceptCurrentDocuments();
      }}
      onRetry={() => {
        setReloadToken(
          (value) => value + 1,
        );
      }}
      onDisconnect={() => {
        void onDisconnect();
      }}
      onExitComplete={completeAcceptedTransition}
    />
  );
}
