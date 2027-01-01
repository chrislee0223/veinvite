'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  PROGRESS_CLAIM_COPY,
} from '@/lib/i18n/progressClaimCopy';
import {
  WALLET_SESSION_COPY,
} from '@/lib/i18n/walletSessionCopy';
import {
  isLocale,
  isRtlLocale,
  type Locale,
} from '@/lib/i18n/locales';
import type {
  RewardActionItem,
  RewardActionResponse,
} from '@/lib/notifications/rewardAction';
import {
  dispatchRewardClaimUpdated,
  notifyRewardClaimSessionInvalid,
  REWARD_ACTION_READ_TIMEOUT_MS,
} from '@/lib/rewards/rewardClaimClient';
import { submitLegacyRewardClaim } from '@/lib/rewards/legacyRewardClaimSubmission';
import { fetchWithin } from '@/lib/fetchWithin';

const B3TR_SCALE = 10n ** 18n;

function formatB3trWei(value: string): string {
  if (!/^\d+$/u.test(value)) return '—';

  try {
    const amount = BigInt(value);
    const whole = amount / B3TR_SCALE;
    const fraction = (amount % B3TR_SCALE)
      .toString()
      .padStart(18, '0')
      .slice(0, 4)
      .replace(/0+$/u, '');

    return `${whole.toString()}${fraction ? `.${fraction}` : ''}`;
  } catch {
    return '—';
  }
}

export function RestrictedApprovedRewardClaims({
  locale,
}: {
  locale: Locale;
}) {
  const supportedLocale = isLocale(locale) ? locale : 'en';
  const copy = PROGRESS_CLAIM_COPY[supportedLocale];
  const sessionCopy = WALLET_SESSION_COPY[supportedLocale];
  const [actions, setActions] =
    useState<RewardActionItem[]>([]);
  const [resolved, setResolved] = useState(false);
  const [error, setError] = useState('');
  const [claimPendingCode, setClaimPendingCode] =
    useState<string | null>(null);

  const mounted = useRef(false);
  const claimInFlight = useRef(false);
  const actionRead = useRef<AbortController | null>(null);
  const loadActions = useCallback(async (quiet = false) => {
    if (!mounted.current) return;
    actionRead.current?.abort();
    const controller = new AbortController();
    actionRead.current = controller;
    const current = () => mounted.current && !controller.signal.aborted && actionRead.current === controller;
    try {
      const response = await fetchWithin(REWARD_ACTION_READ_TIMEOUT_MS,
        '/api/notifications/reward-actions',
        {
          cache: 'no-store',
          credentials: 'include',
          signal: controller.signal,
        },
      );

      let body: RewardActionResponse;
      try {
        body = (await response.json()) as RewardActionResponse;
      } catch {
        throw new Error('INVALID_REWARD_ACTION_RESPONSE');
      }

      if (!current()) return;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          notifyRewardClaimSessionInvalid();
        }
        throw new Error(
          body.error || 'REWARD_ACTION_LOAD_FAILED',
        );
      }

      setActions(
        Array.isArray(body.actions)
          ? body.actions
          : [],
      );
      if (!quiet) setError('');
    } catch (loadError) {
      if (!current()) return;
      console.warn(
        'Restricted approved reward actions could not be loaded:',
        loadError,
      );
      if (!quiet) setError(copy.claimFailed);
    } finally {
      if (current()) {
        actionRead.current = null;
        setResolved(true);
      }
    }
  }, [copy.claimFailed]);

  useEffect(() => {
    mounted.current = true;
    void loadActions();

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadActions();
      }
    }, 60_000);

    return () => {
      mounted.current = false;
      actionRead.current?.abort();
      window.clearInterval(timer);
    };
  }, [loadActions]);

  const claimReward = useCallback(async (
    action: RewardActionItem,
  ) => {
    if (
      claimPendingCode || claimInFlight.current ||
      action.status !== 'AWAITING_CLAIM'
    ) {
      return;
    }

    claimInFlight.current = true;
    setClaimPendingCode(action.inviteCode);
    setError('');

    try {
      const result = await submitLegacyRewardClaim(
        action.inviteCode, copy.claimFailed, () => mounted.current,
      );
      if (!mounted.current || result.kind === 'CANCELLED') return;
      if (result.kind === 'ACCEPTED') {
        // Keep the confirmed acceptance visible even if the follow-up list read fails.
        const observed = result.reconciliation;
        setActions(previous => observed?.kind === 'ABSENT'
          ? previous.filter(item => item.inviteCode !== action.inviteCode)
          : previous.map(item => item.inviteCode === action.inviteCode
            ? observed?.kind === 'ACTION' ? observed.action : { ...item, status: 'QUEUED' as const }
            : item));
        dispatchRewardClaimUpdated(action.inviteCode);
      } else {
        setError(copy.claimFailed);
      }
      await loadActions(true);
    } finally {
      claimInFlight.current = false;
      if (mounted.current) setClaimPendingCode(null);
    }
  }, [
    claimPendingCode,
    copy.claimFailed,
    loadActions,
  ]);

  if (
    resolved &&
    actions.length === 0 &&
    !error
  ) {
    return null;
  }

  return (
    <section
      data-veinvite-restricted-approved-rewards="true"
      aria-live="polite"
      dir={isRtlLocale(supportedLocale) ? 'rtl' : 'ltr'}
      style={{
        display: 'grid',
        gap: '10px',
        width: '100%',
        padding: '14px',
        boxSizing: 'border-box',
        border:
          '1px solid var(--gx-line)',
        borderRadius: '16px',
        background:
          'transparent',
        textAlign: 'start',
      }}
    >
      <div
        style={{
          display: 'flex',
                flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
        }}
      >
        <strong
          style={{
            fontSize: '0.86rem',
          }}
        >
          {copy.rewardsTitle}
        </strong>
        {actions.length > 0 ? (
          <span
            style={{
              opacity: 0.72,
              fontSize: '0.74rem',
              fontWeight: 800,
            }}
          >
            {copy.rewardsCount(actions.length)}
          </span>
        ) : null}
      </div>

      {!resolved ? (
        <span
          aria-busy="true"
          style={{
            opacity: 0.64,
            fontSize: '0.78rem',
          }}
        >
          {copy.finalCheck}
        </span>
      ) : null}

      {actions.map((action) => {
        const waiting =
          action.status === 'AWAITING_CLAIM';
        const pending =
          claimPendingCode === action.inviteCode;
        const amount =
          action.claimAmountWei
            ? formatB3trWei(
                action.claimAmountWei,
              )
            : '—';
        const promotionAmount =
          action.promotionAmountWei &&
          /^\d+$/u.test(action.promotionAmountWei) &&
          BigInt(action.promotionAmountWei) > 0n
            ? formatB3trWei(action.promotionAmountWei)
            : null;

        return (
          <article
            key={action.inviteCode}
            style={{
              display: 'grid',
              gridTemplateColumns:
                'minmax(0,1fr) auto',
              alignItems: 'center',
              gap: '10px',
              padding: '12px',
              borderRadius: '13px',
              background:
                'transparent',
            }}
          >
            <div
              style={{
                minWidth: 0,
                display: 'grid',
                gap: '3px',
              }}
            >
              <span
                style={{
                  opacity: 0.7,
                  fontSize: '0.72rem',
                }}
              >
                {copy.rewardAvailable}
              </span>
              <strong
                style={{
                  fontSize: '0.98rem',
                }}
              >
                {amount} B3TR
              </strong>
              {promotionAmount ? (
                <span
                  style={{
                    color: 'var(--gx-ink)',
                    fontSize: '0.68rem',
                    fontWeight: 800,
                  }}
                >
                  X +{promotionAmount} B3TR
                </span>
              ) : null}
              <small
                dir="ltr"
                style={{
                  opacity: 0.52,
                  fontSize: '0.68rem',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {action.inviteCode}
              </small>
            </div>

            {waiting ? (
              <button
                type="button"
                disabled={Boolean(claimPendingCode) || !action.claimAmountWei}
                onClick={() => {
                  void claimReward(action);
                }}
                style={{
                  minHeight: '40px',
                  padding: '0 13px',
                  border: 0,
                  borderRadius: '11px',
                  background:
                    'var(--gx-gold)',
                  color: 'var(--gx-on-gold)',
                  cursor: claimPendingCode
                    ? 'wait'
                    : 'pointer',
                  font: 'inherit',
                  fontSize: '0.75rem',
                  fontWeight: 850,
                  opacity: claimPendingCode
                    ? 0.62
                    : 1,
                }}
              >
                {pending
                  ? copy.claiming
                  : copy.claimReward}
              </button>
            ) : (
              <span
                style={{
                  maxWidth: '120px',
                  textAlign: 'end',
                  opacity: 0.74,
                  fontSize: '0.72rem',
                  fontWeight: 750,
                  lineHeight: 1.35,
                }}
              >
                {action.broadcastConfirmedAt &&
                action.txId
                  ? copy.transferConfirmed
                  : copy.claimQueued}
              </span>
            )}
          </article>
        );
      })}

      {error ? (
        <div
          role="alert"
          style={{
            display: 'flex',
                flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            fontSize: '0.74rem',
            color: 'var(--gx-bad)',
          }}
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              void loadActions();
            }}
            style={{
              flex: '0 0 auto',
              border:
                '1px solid var(--gx-line)',
              borderRadius: '9px',
              padding: '7px 10px',
              background:
                'transparent',
              color: 'var(--gx-ink)',
              cursor: 'pointer',
              font: 'inherit',
              fontSize: '0.7rem',
              fontWeight: 750,
            }}
          >
            {sessionCopy.tryAgain}
          </button>
        </div>
      ) : null}
    </section>
  );
}
