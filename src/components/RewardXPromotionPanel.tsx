'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  getLocaleDirection,
  type SupportedLocale,
} from '@/lib/i18n/locales';
import { REWARD_X_PROMOTION_COPY } from '@/lib/i18n/rewardXPromotionCopy';
import { REWARD_X_PROMOTION_AUTO_COPY } from '@/lib/i18n/rewardXPromotionAutoCopy';
import {
  rewardReceiptShareLabel,
  rewardReceiptXIntentUrl,
  rewardXPromotionShareUrl,
} from '@/lib/rewards/rewardReceiptShare';
import { ShareTextCopyButton } from '@/components/ShareTextCopyButton';
import { xIntentText } from '@/lib/rewards/xIntentText';
import { XBrowserConnect } from '@/components/XBrowserConnect';
import {
  notifyRewardClaimSessionInvalid,
} from '@/lib/rewards/rewardClaimClient';

type PromotionState =
  | 'OPEN'
  | 'SUBMISSION_GRACE'
  | 'VERIFYING'
  | 'RETENTION'
  | 'REVIEW_REQUIRED'
  | 'PAYOUT_PENDING'
  | 'PAID'
  | 'EXPIRED'
  | 'RELEASED';

type Promotion = {
  inviteCode: string;
  state: PromotionState;
  amountWei: string;
  amountB3tr: string;
  openedAt: string | null;
  postDeadlineAt: string;
  submissionGraceSeconds: number;
  shareToken: string | null;
  submittedAt: string | null;
  verifyAfter: string | null;
  paidAt: string | null;
};

type PromotionResponse = {
  newOffersEnabled?: boolean;
  promotionPending?: boolean;
  xConnectAvailable?: boolean;
  xConnected?: boolean;
  xUrlLessEnabled?: boolean;
  promotion?: Promotion | null;
};

function openIntent(
  intentUrl: string,
  onRewardShare?: (intentUrl: string) => void,
) {
  if (!intentUrl) return;

  if (onRewardShare) {
    onRewardShare(intentUrl);
    return;
  }

  window.open(
    intentUrl,
    '_blank',
    'noopener,noreferrer',
  );
}

export function RewardXPromotionPanel({
  locale,
  inviteCode,
  receiptAmountB3tr,
  rewardShareUrl,
  onRewardShare,
  bonusOnly = false,
}: {
  locale: SupportedLocale;
  inviteCode: string;
  receiptAmountB3tr: string;
  rewardShareUrl: string;
  onRewardShare?: (intentUrl: string) => void;
  /** Only show an authenticated, still-active bonus in Home. */
  bonusOnly?: boolean;
}) {
  const copy = REWARD_X_PROMOTION_COPY[locale];
  const autoCopy = REWARD_X_PROMOTION_AUTO_COPY[locale];
  const direction = getLocaleDirection(locale);
  const [state, setState] =
    useState<PromotionResponse | null>(null);
  const [loading, setLoading] =
    useState(true);
  const [loadError, setLoadError] =
    useState(false);
  const requestSequenceRef = useRef(0);
  const lastFocusRefreshAtRef = useRef(0);

  const load = useCallback(async () => {
    // State requests can overlap (timers, focus, manual verification). The
    // most recently started request alone may update this receipt's UI.
    const requestSequence = ++requestSequenceRef.current;
    try {
      const response = await fetch(
        `/api/rewards/x-promotion?inviteCode=${encodeURIComponent(inviteCode)}`,
        {
          cache: 'no-store',
          // A hung state read must not hide the X offer indefinitely.
          // Expiry, offer validation, and reward authority remain server-side.
          signal: AbortSignal.timeout(12_000),
        },
      );
      const body =
        (await response.json()) as PromotionResponse;

      if (requestSequence !== requestSequenceRef.current) return;

      if (response.status === 401 || response.status === 403) {
        notifyRewardClaimSessionInvalid();
      }

      if (!response.ok) {
        throw new Error('X promotion state unavailable.');
      }

      setState(body);
      setLoadError(false);
    } catch {
      if (requestSequence === requestSequenceRef.current) {
        setLoadError(true);
      }
    } finally {
      if (requestSequence === requestSequenceRef.current) {
        setLoading(false);
      }
    }
  }, [inviteCode]);

  useEffect(() => {
    setState(null);
    setLoading(true);
    setLoadError(false);
    void load();
    return () => {
      // A prior invite's response must not revive its share token/status
      // after the panel is unmounted or its invite identity changes.
      requestSequenceRef.current += 1;
    };
  }, [load]);

  const promotion = state?.promotion ?? null;
  const poll =
    state?.promotionPending === true ||
    [
      'VERIFYING',
      'RETENTION',
      'REVIEW_REQUIRED',
      'PAYOUT_PENDING',
    ].includes(promotion?.state ?? '');

  useEffect(() => {
    if (!poll) return;

    const timer = window.setInterval(
      () => void load(),
      30_000,
    );

    return () => window.clearInterval(timer);
  }, [load, poll]);

  // Returning from X (composer or OAuth) must refresh the server-owned
  // bonus lifecycle immediately. OPEN offers are intentionally not polled
  // every 30 seconds, so without this listener users can see stale guidance.
  useEffect(() => {
    const active = state?.promotionPending === true ||
      ['OPEN', 'SUBMISSION_GRACE', 'VERIFYING', 'RETENTION',
        'REVIEW_REQUIRED', 'PAYOUT_PENDING'].includes(promotion?.state ?? '');
    if (!active) return;

    const refreshOnFocus = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusRefreshAtRef.current < 15_000) return;
      lastFocusRefreshAtRef.current = now;
      void load();
    };

    document.addEventListener('visibilitychange', refreshOnFocus);
    window.addEventListener('focus', refreshOnFocus);
    return () => {
      document.removeEventListener('visibilitychange', refreshOnFocus);
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, [load, promotion?.state, state?.promotionPending]);

  // An open receipt may stay mounted past the 24-hour post deadline.
  // Refresh at each state boundary rather than polling every 30 seconds for
  // a full day or showing an already-expired share button indefinitely.
  useEffect(() => {
    if (
      !promotion ||
      !['OPEN', 'SUBMISSION_GRACE'].includes(promotion.state)
    ) {
      return;
    }

    const postDeadline = Date.parse(promotion.postDeadlineAt);
    if (!Number.isFinite(postDeadline)) return;

    const transitionAt =
      promotion.state === 'OPEN'
        ? postDeadline
        : postDeadline + promotion.submissionGraceSeconds * 1000;
    const delayMs = Math.max(
      1_000,
      Math.min(transitionAt - Date.now() + 1_000, 86_401_000),
    );
    const timer = window.setTimeout(
      () => void load(),
      delayMs,
    );

    return () => window.clearTimeout(timer);
  }, [
    load,
    promotion?.state,
    promotion?.postDeadlineAt,
    promotion?.submissionGraceSeconds,
  ]);

  const genericShareIntent = useMemo(() => {
    if (
      loading ||
      loadError ||
      promotion ||
      state?.promotionPending === true ||
      !rewardShareUrl
    ) {
      return '';
    }

    return rewardReceiptXIntentUrl({
      locale,
      amountB3tr: receiptAmountB3tr,
      referralUrl: rewardShareUrl,
    });
  }, [
    loadError,
    loading,
    locale,
    promotion,
    receiptAmountB3tr,
    rewardShareUrl,
    state?.promotionPending,
  ]);

  const promotionShareIntent = useMemo(() => {
    if (
      promotion?.state !== 'OPEN' ||
      state?.xUrlLessEnabled !== true ||
      state?.xConnected !== true ||
      !promotion.shareToken ||
      !rewardShareUrl
    ) {
      return '';
    }

    const promotionUrl =
      rewardXPromotionShareUrl({
        referralUrl: rewardShareUrl,
        shareToken: promotion.shareToken,
      });

    if (!promotionUrl) return '';

    return rewardReceiptXIntentUrl({
      locale,
      amountB3tr: receiptAmountB3tr,
      referralUrl: promotionUrl,
    });
  }, [
    locale,
    promotion,
    receiptAmountB3tr,
    rewardShareUrl,
    state?.xUrlLessEnabled,
    state?.xConnected,
  ]);

  if (loading) {
    return null;
  }

  // A transient server read failure must keep a visible retry action rather
  // than silently making an active X promotion offer disappear.
  if (loadError) {
    return (
      <div className="promotionStatus" lang={locale} dir={direction}>
        <span>{copy.title}</span>
        <button
          type="button"
          className="promotionRetry"
          onClick={() => {
            setLoading(true);
            void load();
          }}
        >
          {copy.retry}
        </button>
        <style jsx>{`
          .promotionStatus{min-width:0;margin-top:14px;padding:12px;border:1px solid var(--gx-line);border-radius:12px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;color:var(--gx-dim);font-size:.62rem;overflow-wrap:break-word}
          .promotionStatus>span{min-width:0;flex:1 1 150px;overflow-wrap:anywhere}
          .promotionRetry{max-width:100%;min-height:34px;padding:7px 10px;border:1px solid var(--gx-line);border-radius:10px;background:transparent;color:var(--gx-ink);font:inherit;font-size:.61rem;font-weight:850;line-height:1.35;white-space:normal;overflow-wrap:anywhere;text-align:center;cursor:pointer}
        `}</style>
      </div>
    );
  }

  // Home shows active X progress through retention and payout preparation.
  // It hides generic, expired or already-paid promotions, never a valid
  // opportunity or a current verification-in-progress state.
  if (
    bonusOnly &&
    state?.promotionPending !== true &&
    !['OPEN', 'SUBMISSION_GRACE', 'VERIFYING', 'RETENTION',
      'REVIEW_REQUIRED', 'PAYOUT_PENDING'].includes(promotion?.state ?? '')
  ) return null;

  if (!promotion) {
    if (state?.promotionPending === true) {
      return (
        <div className="promotionPreparing" lang={locale} dir={direction}>
          {copy.preparingBody}
          <style jsx>{`
            .promotionPreparing{min-width:0;margin-top:14px;padding:11px 12px;border:1px solid var(--gx-line);border-radius:12px;background:transparent;color:var(--gx-sub);font-size:.62rem;line-height:1.55;overflow-wrap:break-word}
          `}</style>
        </div>
      );
    }

    if (!genericShareIntent) return null;

    return (
      <><button
        type="button"
        className="genericShare"
        lang={locale}
        dir={direction}
        aria-label={rewardReceiptShareLabel(locale)}
        onClick={() =>
          openIntent(
            genericShareIntent,
            onRewardShare,
          )
        }
      >
        {rewardReceiptShareLabel(locale)}
        <style jsx>{`
          .genericShare{width:100%;min-width:0;min-height:44px;margin-top:14px;padding:10px 14px;border:1px solid var(--gx-line);border-radius:12px;background:var(--gx-ink);color:var(--gx-on-gold);font:inherit;font-size:.75rem;font-weight:950;line-height:1.35;white-space:normal;overflow-wrap:anywhere;text-align:center;cursor:pointer}
          .genericShare:focus-visible{outline:2px solid var(--gx-gold-edge);outline-offset:2px}
        `}</style>
      </button>
      <ShareTextCopyButton text={xIntentText(genericShareIntent)} locale={locale}/></>
    );
  }

  const usesAuto = state?.xUrlLessEnabled === true;

  const body =
    promotion.state === 'OPEN'
      ? usesAuto
        ? state?.xConnected
          ? (autoCopy.autoOpenBody)
          : (autoCopy.autoConnectBody)
        : copy.preparingBody
      : promotion.state === 'SUBMISSION_GRACE'
        ? usesAuto
          ? (autoCopy.autoGraceBody)
          : copy.preparingBody
        : promotion.state === 'VERIFYING'
          ? copy.verifyingBody
          : promotion.state === 'RETENTION'
            ? copy.retentionBody
            : promotion.state === 'REVIEW_REQUIRED'
              ? copy.reviewBody
              : promotion.state === 'PAYOUT_PENDING'
                ? copy.payoutBody
                : promotion.state === 'PAID'
                  ? copy.paidBody
                  : promotion.state === 'RELEASED'
                    ? copy.releasedBody
                    : copy.expiredBody;

  return (
    <section className="promotionPanel" lang={locale} dir={direction}>
      <div className="promotionHeading">
        <strong>{copy.title}</strong>
        <span dir="ltr">+{promotion.amountB3tr} B3TR</span>
      </div>
      <p>{body}</p>

      {promotionShareIntent ? (
        <><button
          type="button"
          className="promotionShare"
          onClick={() => {
            // Backgrounded tabs can delay expiry timers. Recheck against
            // the immutable server-issued deadline on the actual click.
            if (Date.now() >= Date.parse(promotion.postDeadlineAt)) {
              void load();
              return;
            }
            openIntent(
              promotionShareIntent,
              onRewardShare,
            );
          }}
        >
          <span>{rewardReceiptShareLabel(locale)}</span>
          <b dir="ltr">+{promotion.amountB3tr} B3TR</b>
        </button>
        <ShareTextCopyButton text={xIntentText(promotionShareIntent)} locale={locale} deadline={promotion.postDeadlineAt}/></>
      ) : null}

      {promotion.state === 'OPEN' && usesAuto && state?.xConnectAvailable ? (
        state.xConnected ? (
          <p className="promotionConnectState" role="status">
            {autoCopy.autoConnectedX}
          </p>
        ) : (
          <>
          <button
            type="button"
            className="promotionConnect"
            onClick={() => {
              window.location.assign(
                `/api/rewards/x-promotion/x-connect/start?inviteCode=${encodeURIComponent(inviteCode)}`,
              );
            }}
          >
            {autoCopy.connectX}
          </button>
          <XBrowserConnect reference={inviteCode} locale={locale} className="promotionOther" />
          </>
        )
      ) : null}

      <style jsx>{`
        .promotionPanel{min-width:0;margin-top:14px;padding:13px;border:1px solid var(--gx-line);border-radius:14px;background:transparent}
        .promotionHeading{min-width:0;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:8px 12px}
        .promotionHeading strong{min-width:0;color:var(--gx-gold-text);font-size:.7rem;line-height:1.4;overflow-wrap:anywhere;text-wrap:balance}
        .promotionHeading span{min-width:0;color:var(--gx-gold-text);font-size:.68rem;font-weight:950;font-variant-numeric:tabular-nums;white-space:nowrap;unicode-bidi:isolate}
        .promotionPanel p{min-width:0;margin:8px 0 0;color:var(--gx-dim);font-size:.62rem;line-height:1.55;overflow-wrap:break-word;text-wrap:pretty}
        .promotionShare{width:100%;min-width:0;min-height:44px;margin-top:12px;padding:10px 14px;border:1px solid var(--gx-line);border-radius:12px;background:var(--gx-ink);color:var(--gx-on-gold);font:inherit;font-size:.72rem;font-weight:950;line-height:1.35;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:3px 6px;white-space:normal;text-align:center;overflow-wrap:anywhere}
        .promotionShare b{font:inherit;font-weight:950;white-space:nowrap;unicode-bidi:isolate}
        .promotionConnect{width:100%;min-width:0;min-height:42px;margin-top:10px;padding:9px 12px;border:1px solid var(--gx-gold-edge);border-radius:11px;background:transparent;color:var(--gx-gold-text);font:inherit;font-size:.7rem;font-weight:900;line-height:1.35;white-space:normal;overflow-wrap:anywhere;text-align:center;cursor:pointer}
        .promotionPanel :global(.promotionOther){width:100%;min-width:0;min-height:42px;margin-top:4px;padding:9px 12px;border:0;background:transparent;color:var(--gx-sub);font:inherit;font-size:.68rem;font-weight:800;line-height:1.35;white-space:normal;overflow-wrap:anywhere;text-align:center;cursor:pointer}
        .promotionConnectState{margin-top:10px;color:var(--gx-gold-text)!important;overflow-wrap:break-word}
        .promotionConnect:focus-visible{outline:2px solid var(--gx-gold-edge);outline-offset:2px}
        .promotionShare:focus-visible{outline:2px solid var(--gx-gold-edge);outline-offset:2px}
        @media(max-width:430px){.promotionHeading{grid-template-columns:1fr}}
      `}</style>
    </section>
  );
}
