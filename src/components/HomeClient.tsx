'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import dynamic from 'next/dynamic';

import {
  AppBottomNavigation,
  type AppTab,
} from './AppBottomNavigation';
import { localeAfterStartup } from '@/lib/screenStill';
import { AppHeader } from './AppHeader';
import { PreviewRanks } from './PreviewRanks';
import { FriendSlot } from './game/FriendSlot';
import { GameIcon, InviteSteps } from './game/GameUi';
import { MyMission } from './game/MyMission';
import { PreviewRoundPool } from './PreviewRoundPool';
import { PublicRewardForecastCard } from './PublicRewardForecastCard';
import type { FirstPaintPublicRewardForecast } from '@/lib/rewards/publicRewardForecastFirstPaint';
import {
  SOFT_FOCUS_MOTION_CSS,
  softFocusCloseDelay,
} from './SoftFocusMotion';
import {
  TransientSnackbar,
  type TransientFeedback,
  type TransientFeedbackKind,
} from './TransientSnackbar';
import { useWalletLauncher } from './WalletControl';
import { MultilevelClaims } from './MultilevelClaims';
import { OPEN_LEADERBOARD_EVENT } from '@/lib/networkVisit';
import { useOpenRoundRewards } from '@/hooks/useRoundRewardNotice';
import {
  publishHomeStartupState,
} from '@/lib/homeStartupReadiness';
import { HOME_COPY } from '@/lib/i18n/homeCopy';
import { MANUAL_RELEASE_COPY } from '@/lib/i18n/manualReleaseCopy';
import { deriveCanaryHomeInvites } from '@/lib/canaryHomeDisplay';
import { readNetworkInviteSlotPayload } from '@/lib/networkInviteSlotsClientCache';
import { isCanarySlotDemoReleased, releaseCanarySlotDemo } from '@/lib/canarySlotDemoState';
import { NOTIFICATION_COPY } from '@/lib/i18n/notificationCopy';
import { rewardAdjustedCopy } from '@/lib/i18n/rewardAdjustedCopy';
import { PROGRESS_CLAIM_COPY } from '@/lib/i18n/progressClaimCopy';
import { REFERRAL_LINK_COPY } from '@/lib/i18n/referralLinkCopy';
import { firstScreenCopy } from '@/lib/i18n/game/firstScreenCopy';
import { gameCopy } from '@/lib/i18n/game/gameCopy';
import { fill, roundRewardCopy } from '@/lib/i18n/roundRewardCopy';
import {
  LANGUAGE_STORAGE_KEY,
  isLocale,
  resolveBrowserLocale,
  type SupportedLocale,
} from '@/lib/i18n/locales';
import {
  reportProductAnalyticsEvent,
} from '@/lib/productAnalytics';
import {
  dispatchRewardClaimUpdated,
  reconcileRewardClaimState,
} from '@/lib/rewards/rewardClaimClient';
import type { ReferralLinkRecord } from '@/lib/referralLinks';
import type { InviteRecord } from '@/lib/types';
import {
  formatB3trWei,
  formatPositiveB3trWei,
  missionFlags,
  readCachedReferralLink,
  sameWallet,
} from '@/lib/homeClientHelpers';
import { TransferStatus } from './RewardTransferConfirmationLabel';
import { RewardPaidXFollowups } from './RewardPaidXFollowups';
import { nodeWallet } from '@/lib/networkAppViewHelpers';
import { useRewardPaidTransientFeedback } from '@/hooks/useRewardPaidTransientFeedback';
import { useXPromotionOAuthReturnFeedback } from '@/hooks/useXPromotionOAuthReturnFeedback';
import { useHomeStartupLoader } from '@/hooks/useHomeStartupLoader';
import {
  buildProductionSharePageUrl,
  SOCIAL_SHARE_CARD_VERSION,
} from '@/lib/socialShareCard';

const AppGuide = dynamic(() =>
  import('./AppGuide').then((module) => module.AppGuide),
);
const AppSettings = dynamic(() =>
  import('./AppSettings').then((module) => module.AppSettings),
);
const PublicLeaderboard = dynamic(() =>
  import('./PublicLeaderboard').then((module) => module.PublicLeaderboard),
);

const VERCEL_SHARE_STORAGE_KEY = 'veinvite_vercel_share';
const PUBLIC_NETWORK_TARGET_STORAGE_KEY = 'veinvite-network-public-target-v1';
const VECHAIN_WALLET_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const ACTIVE_STATUSES = new Set([
  'PENDING_ACCEPTANCE',
  'ACTIVATING',
  'UNDER_REVIEW',
]);
const HOME_REFRESH_MS = 60_000;
const EVIDENCE_REFRESH_MS = 120_000;

const HOME_DATA_REFRESH_REQUESTED_EVENT =
  'veinvite-home-data-refresh-requested';
const HOME_DATA_REFRESH_SETTLED_EVENT =
  'veinvite-home-data-refresh-settled';

export function HomeClient({ initialRewardForecast = null, showPreviewClaims = false, previewV2 = false }: {
  previewV2?: boolean;
  showPreviewClaims?: boolean;
  initialRewardForecast?: FirstPaintPublicRewardForecast | null;
}) {
  const {
    wallet,
    openWallet,
    connectAnotherWallet,
    disconnectWallet,
    isWalletActionPending,
    isWalletModalOpen,
  } = useWalletLauncher();

  const [locale, setLocale] = useState<SupportedLocale>(localeAfterStartup);
  const [invites, setInvites] = useState<InviteRecord[]>([]);
  const [canaryHomeDisplay, setCanaryHomeDisplay] = useState<{
    wallet: string;
    invitations: InviteRecord[];
  } | null>(null);
  const [referralLink, setReferralLink] = useState<ReferralLinkRecord | null>(null);
  const [invitesReady, setInvitesReady] = useState(false);
  const [invitesFailed, setInvitesFailed] = useState(false);
  const [referralLinkVerified, setReferralLinkVerified] = useState(false);
  const [referralLinkFailed, setReferralLinkFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] =
    useState<TransientFeedback | null>(null);
  const [demand,setDemand]=useState<{wallet:string;count:number}|null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [vercelShareToken, setVercelShareToken] = useState('');
  const [cancelTarget, setCancelTarget] =
    useState<InviteRecord | null>(null);
  const [cancelVisible, setCancelVisible] = useState(false);
  const cancelCloseTimerRef = useRef<number | null>(null);
  const [claimPendingCode, setClaimPendingCode] = useState<string | null>(null);
  const feedbackIdRef = useRef(0);
  const deferredFeedbackRef = useRef<TransientFeedback | null>(null);
  const activeWalletRef = useRef<string | null>(wallet);
  activeWalletRef.current = wallet;
  const evidenceSyncAttemptRef = useRef<Map<string, number>>(new Map());
  const cancelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const cancelDialogRef = useRef<HTMLDivElement | null>(null);
  const cancelKeepRef = useRef<HTMLButtonElement | null>(null);

  const t = HOME_COPY[locale];
  const referral = REFERRAL_LINK_COPY[locale];
  const progressCopy = PROGRESS_CLAIM_COPY[locale];
  const releaseCopy = MANUAL_RELEASE_COPY[locale];

  const clearFeedback = useCallback(() => {
    deferredFeedbackRef.current = null;
    setFeedback((current) => current?.kind === 'reward' ? current : null);
  }, []);

  const dismissFeedback = useCallback(() => {
    setFeedback(() => {
      const next = deferredFeedbackRef.current;
      deferredFeedbackRef.current = null;
      return next;
    });
  }, []);

  const showFeedback = useCallback((
    kind: TransientFeedbackKind,
    text: string,
  ) => {
    feedbackIdRef.current += 1;
    const next = { id: feedbackIdRef.current, kind, text } as const;
    setFeedback((current) => {
      if (current?.kind === 'reward') {
        deferredFeedbackRef.current = next;
        return current;
      }
      return next;
    });
  }, []);


  useXPromotionOAuthReturnFeedback(showFeedback);

  useRewardPaidTransientFeedback({
    wallet,
    locale,
    referralLink,
    referralLinkVerified,
    referralLinkFailed,
    feedback,
    setFeedback,
  });

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    } catch {
      }
    const initialLocale = isLocale(saved)
      ? saved
      : resolveBrowserLocale(window.navigator.languages, 'en');

    setLocale(initialLocale);
    document.documentElement.lang = initialLocale;

    const handleLanguageChange = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (isLocale(detail)) setLocale(detail);
    };

    window.addEventListener(
      'veinvite-language-change',
      handleLanguageChange,
    );
    return () => window.removeEventListener(
      'veinvite-language-change',
      handleLanguageChange,
    );
  }, []);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const tokenFromUrl = searchParams.get('_vercel_share');
    let storedToken: string | null = null;
    try {
      storedToken = window.sessionStorage.getItem(
        VERCEL_SHARE_STORAGE_KEY,
      );
    } catch {
    }
    const token = tokenFromUrl ?? storedToken ?? '';
    if (!token) return;
    try {
      window.sessionStorage.setItem(VERCEL_SHARE_STORAGE_KEY, token);
    } catch {
    }
    setVercelShareToken(token);
  }, []);

  useEffect(() => {
    activeWalletRef.current = wallet;
    deferredFeedbackRef.current = null;
    setClaimPendingCode(null);
    setCancelTarget(null);
    setInvites([]);
    setInvitesReady(false);
    setInvitesFailed(false);
    setReferralLinkVerified(false);
    setReferralLinkFailed(false);
    setReferralLink(wallet ? readCachedReferralLink(wallet) : null);
  }, [wallet]);

  useEffect(() => {
    const hasStartupError =
      Boolean(wallet) &&
      (invitesFailed || referralLinkFailed);
    const homeReady =
      !wallet ||
      (invitesReady && referralLinkVerified);

    publishHomeStartupState({
      status: hasStartupError
        ? 'error'
        : homeReady
          ? 'ready'
          : 'loading',
      walletAddress: wallet,
      invitesReady: wallet ? invitesReady : true,
      referralLinkReady: wallet
        ? referralLinkVerified
        : true,
      errorMessage: hasStartupError
        ? invitesFailed
          ? t.loadError
          : t.createError
        : undefined,
    });
  }, [
    wallet,
    invitesReady,
    invitesFailed,
    referralLinkVerified,
    referralLinkFailed,
    t.loadError,
    t.createError,
  ]);

  const changeLocale = (nextLocale: SupportedLocale) => {
    clearFeedback();
    setLocale(nextLocale);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLocale);
    } catch {
    }
    document.documentElement.lang = nextLocale;
    window.dispatchEvent(
      new CustomEvent('veinvite-language-change', {
        detail: nextLocale,
      }),
    );
  };

  const changeTab = (nextTab: AppTab) => {
    clearFeedback();
    setActiveTab(nextTab);
    setCancelTarget(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  useOpenRoundRewards(() => changeTab('home'));

  useEffect(() => {
    const openLeaderboard = () => {
      setActiveTab('leaderboard');
      window.dispatchEvent(new CustomEvent('veinvite-analytics-view', { detail: 'leaderboard' }));
    };
    window.addEventListener(OPEN_LEADERBOARD_EVENT, openLeaderboard);
    return () => window.removeEventListener(OPEN_LEADERBOARD_EVENT, openLeaderboard);
  }, []);

  useEffect(() => {
    const openPublicNetwork = (event: Event) => {
      const detail = (event as CustomEvent<{ wallet?: unknown }>).detail;
      const requestedWallet =
        typeof detail?.wallet === 'string'
          ? detail.wallet.trim().toLowerCase()
          : '';
      if (!VECHAIN_WALLET_PATTERN.test(requestedWallet)) return;

      try {
        window.sessionStorage.setItem(
          PUBLIC_NETWORK_TARGET_STORAGE_KEY,
          requestedWallet,
        );
      } catch {
      }

      clearFeedback();
      setCancelTarget(null);
      setActiveTab('guide');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.dispatchEvent(
        new CustomEvent('veinvite-analytics-view', {
          detail: 'guide',
        }),
      );
    };

    window.addEventListener(
      'veinvite-open-public-network',
      openPublicNetwork,
    );
    return () =>
      window.removeEventListener(
        'veinvite-open-public-network',
        openPublicNetwork,
      );
  }, [clearFeedback]);

  useEffect(() => {
    setCanaryHomeDisplay(null);
    if (!wallet || !invitesReady) return;

    const requestWallet = wallet;
    let active = true;
    void (async () => {
      try {
        const payload = await readNetworkInviteSlotPayload(requestWallet);
        const invitations = deriveCanaryHomeInvites(payload, requestWallet);
        if (active && invitations &&
          sameWallet(activeWalletRef.current, requestWallet)) {
          setCanaryHomeDisplay({
            wallet: requestWallet,
            invitations: invitations.filter((invite) =>
              !isCanarySlotDemoReleased(requestWallet, invite.inviteSlot as 1 | 2)),
          });
        }
      } catch {
      }
    })();
    return () => {
      active = false;
    };
  }, [wallet, invitesReady]);

  const load = useHomeStartupLoader({
    wallet, copy: t, activeWalletRef,
    setInvites, setInvitesReady, setInvitesFailed,
    setReferralLink, setReferralLinkVerified, setReferralLinkFailed,
    invitesReady, referralLinkVerified, invitesFailed, referralLinkFailed,
    showFeedback,
  });

  useEffect(() => {
    if (!wallet) return;

    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        void load(true, false, true);
      }
    };

    const timer = window.setInterval(
      refreshIfVisible,
      HOME_REFRESH_MS,
    );
    document.addEventListener('visibilitychange', refreshIfVisible);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [wallet, load]);

  useEffect(() => {
    if (!wallet) return;

    const refreshHomeData = (event: Event) => {
      const detail = event instanceof CustomEvent
        ? event.detail as {
            manual?: boolean;
            source?: string;
            walletAddress?: string;
            fingerprint?: string;
          }
        : null;
      const manualRetry = detail?.manual === true;
      const fromInvitePoll =
        detail?.source === 'invite-poll' &&
        detail.walletAddress === wallet &&
        typeof detail.fingerprint === 'string';
      // Only an authoritative successful Home read acknowledges the poll.
      // Background failures remain silent, but are retried on later checks.
      void load(!manualRetry, manualRetry, fromInvitePoll).then((success) => {
        if (!fromInvitePoll) return;
        window.dispatchEvent(
          new CustomEvent(HOME_DATA_REFRESH_SETTLED_EVENT, {
            detail: {
              walletAddress: wallet,
              fingerprint: detail.fingerprint,
              success,
            },
          }),
        );
      });
    };

    window.addEventListener(
      HOME_DATA_REFRESH_REQUESTED_EVENT,
      refreshHomeData,
    );
    return () => window.removeEventListener(
      HOME_DATA_REFRESH_REQUESTED_EVENT,
      refreshHomeData,
    );
  }, [wallet, load]);

  const slotOccupyingInvites = useMemo(
    () => invites
      .filter((invite) => {
        if (invite.sybilStatus === 'BLOCKED' || invite.seatFreedAt) return false;
        if (ACTIVE_STATUSES.has(invite.status)) return true;
        return (
          invite.status === 'COMPLETED' &&
          !invite.slotReleasedAt
        );
      })
      .sort((a, b) =>
        (a.inviteSlot ?? 1) - (b.inviteSlot ?? 1) ||
        b.createdAt.localeCompare(a.createdAt),
      ),
    [invites],
  );

  const slotInvites = useMemo(() => {
    const slots = new Map<1 | 2, InviteRecord>();
    for (const invite of slotOccupyingInvites) {
      const slot = invite.inviteSlot === 2 ? 2 : 1;
      if (!slots.has(slot)) slots.set(slot, invite);
    }
    return slots;
  }, [slotOccupyingInvites]);

  const showingCanarySlots = Boolean(wallet && canaryHomeDisplay &&
    sameWallet(canaryHomeDisplay.wallet, wallet));

  const displayedSlotInvites = useMemo(() => {
    if (!wallet || !canaryHomeDisplay ||
      !sameWallet(canaryHomeDisplay.wallet, wallet)) return slotInvites;
    return new Map<1 | 2, InviteRecord>(
      canaryHomeDisplay.invitations.map((invite) => [
        invite.inviteSlot as 1 | 2,
        invite,
      ]),
    );
  }, [wallet, canaryHomeDisplay, slotInvites]);

  const acceptedActiveInvites = useMemo(
    () => slotOccupyingInvites.filter(
      (invite) =>
        Boolean(invite.inviteeAddress) &&
        invite.status !== 'PENDING_ACCEPTANCE' &&
        invite.status !== 'COMPLETED',
    ),
    [slotOccupyingInvites],
  );

  useEffect(() => {
    if (!wallet || acceptedActiveInvites.length < 1) return;

    let running = false;
    const requestWallet = wallet;
    const reconcile = async () => {
      if (
        running ||
        !sameWallet(activeWalletRef.current, requestWallet) ||
        document.visibilityState !== 'visible'
      ) {
        return;
      }

      // Record attempt before POST; browser timeout does not stop server work.
      const dueInvites = acceptedActiveInvites.slice(0, 2).filter((invite) => {
        const key = `${requestWallet}:${invite.code}`;
        const previous = evidenceSyncAttemptRef.current.get(key) ?? 0;
        return Date.now() - previous >= EVIDENCE_REFRESH_MS;
      });
      if (!dueInvites.length) return;

      running = true;
      let hasSuccessfulSync = false;
      try {
        // Serialize payout-capable syncs across both invite slots.
        for (const invite of dueInvites) {
          if (!sameWallet(activeWalletRef.current, requestWallet)) break;

          const key = `${requestWallet}:${invite.code}`;
          evidenceSyncAttemptRef.current.set(key, Date.now());
          try {
            const response = await fetch(
              `/api/invites/${encodeURIComponent(invite.code)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}',
                cache: 'no-store',
                credentials: 'same-origin',
                signal: AbortSignal.timeout(15_000),
              },
            );
            if (response.ok) hasSuccessfulSync = true;
          } catch {
            // Cooldown prevents retries while server work may continue.
          }
        }
        if (
          hasSuccessfulSync &&
          sameWallet(activeWalletRef.current, requestWallet)
        ) {
          await load(true);
        }
      } finally {
        running = false;
      }
    };

    const timer = window.setInterval(
      () => void reconcile(),
      EVIDENCE_REFRESH_MS,
    );
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void reconcile();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [wallet, acceptedActiveInvites, load]);

  const rewardItems = useMemo(
    () => invites.filter((invite) =>
      invite.status === 'COMPLETED' &&
      Boolean(invite.rewardReservedAmountWei) &&
      invite.rewardEligibility !== 'FORFEITED' &&
      invite.rewardQueueStatus !== 'CANCELLED',
    ),
    [invites],
  );

  const outstandingRewards = useMemo(
    () => rewardItems.filter(
      (invite) => invite.rewardEligibility !== 'PAID',
    ),
    [rewardItems],
  );

  const permanentInviteUrl = useMemo(() => {
    if (!referralLink || typeof window === 'undefined') return '';
    const url = new URL(
      `/r/${referralLink.key}`,
      window.location.origin,
    );
    url.searchParams.set('v', SOCIAL_SHARE_CARD_VERSION);
    if (vercelShareToken) {
      url.searchParams.set('_vercel_share', vercelShareToken);
    }
    return url.toString();
  }, [referralLink, vercelShareToken]);

  const rewardShareUrl = referralLink
    ? buildProductionSharePageUrl('s', referralLink.key)
    : '';

  const legacyInviteUrl = useCallback((invite: InviteRecord) => {
    if (typeof window === 'undefined') return '';
    const url = new URL(`/i/${invite.code}`, window.location.origin);
    url.searchParams.set('v', SOCIAL_SHARE_CARD_VERSION);
    if (vercelShareToken) {
      url.searchParams.set('_vercel_share', vercelShareToken);
    }
    return url.toString();
  }, [vercelShareToken]);

  const copyUrl = async (
    url: string,
    flowKey: 'home' | 'legacy_invite' = 'home',
    eventName: 'invite_link_copied' | 'invite_link_shared' = 'invite_link_copied',
  ) => {
    if (!url) return;
    clearFeedback();
    try {
      await navigator.clipboard.writeText(url);
      reportProductAnalyticsEvent({
        eventName,
        outcome: 'success',
        flowKey,
      });
      showFeedback('success', t.copied);
    } catch {
      reportProductAnalyticsEvent({
        eventName,
        outcome: 'failure',
        failureCode: 'unknown',
        flowKey,
      });
      showFeedback('error', t.genericError);
    }
  };

  const shareUrl = async (
    url: string,
    flowKey: 'home' | 'legacy_invite' = 'home',
  ) => {
    if (!url) return;
    clearFeedback();
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'VeInvite',
          text: t.shareText,
          url,
        });
        reportProductAnalyticsEvent({
          eventName: 'invite_link_shared',
          outcome: 'success',
          flowKey,
        });
      } catch (error) {
        if (
          error instanceof DOMException &&
          error.name === 'AbortError'
        ) {
          return;
        }
        reportProductAnalyticsEvent({
          eventName: 'invite_link_shared',
          outcome: 'failure',
          failureCode: 'unknown',
          flowKey,
        });
        return;
      }
      return;
    }
    await copyUrl(url, flowKey, 'invite_link_shared');
  };

  const claimReward = async (invite: InviteRecord) => {
    if (
      !wallet ||
      claimPendingCode ||
      invite.rewardQueueStatus !== 'AWAITING_CLAIM'
    ) {
      return;
    }

    const requestWallet = wallet;
    clearFeedback();
    reportProductAnalyticsEvent({
      eventName: 'reward_claim_started',
      flowKey: 'home',
    });
    setClaimPendingCode(invite.code);

    let failureCode:
      | 'network'
      | 'malformed_response'
      | 'wallet_auth'
      | 'server'
      | 'unknown' = 'unknown';

    try {
      let response: Response;
      try {
        response = await fetch('/api/rewards/claims', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ inviteCode: invite.code }),
        });
      } catch (error) {
        failureCode = 'network';
        throw error;
      }

      let data: { error?: string };
      try {
        data = (await response.json()) as { error?: string };
      } catch (error) {
        failureCode = 'malformed_response';
        throw error;
      }

      if (!response.ok) {
        failureCode =
          response.status === 401 || response.status === 403
            ? 'wallet_auth'
            : response.status >= 500
              ? 'server'
              : 'unknown';
        throw new Error(data.error ?? progressCopy.claimFailed);
      }

      if (!sameWallet(activeWalletRef.current, requestWallet)) return;

      reportProductAnalyticsEvent({
        eventName: 'reward_claim_succeeded',
        outcome: 'success',
        flowKey: 'home',
      });
      dispatchRewardClaimUpdated();
      showFeedback('success', progressCopy.claimQueued);
      await load(true);
    } catch (error) {
      if (!sameWallet(activeWalletRef.current, requestWallet)) return;

      if (failureCode !== 'wallet_auth') {
        const reconciliation = await reconcileRewardClaimState(invite.code);
        if (!sameWallet(activeWalletRef.current, requestWallet)) return;

        const progressed =
          reconciliation.kind === 'ABSENT' ||
          (
            reconciliation.kind === 'ACTION' &&
            reconciliation.action.status !== 'AWAITING_CLAIM'
          );

        if (progressed) {
          reportProductAnalyticsEvent({
            eventName: 'reward_claim_succeeded',
            outcome: 'success',
            flowKey: 'home',
          });
          dispatchRewardClaimUpdated();
          showFeedback('success', progressCopy.claimQueued);
          await load(true);
          return;
        }
      }

      reportProductAnalyticsEvent({
        eventName: 'reward_claim_failed',
        outcome: 'failure',
        failureCode,
        flowKey: 'home',
      });
      showFeedback(
        'error',
        error instanceof Error ? error.message : progressCopy.claimFailed,
      );
      await load(true);
    } finally {
      if (sameWallet(activeWalletRef.current, requestWallet)) {
        setClaimPendingCode(null);
      }
    }
  };

  const closeCancelModal = useCallback(() => {
    if (!cancelTarget || cancelCloseTimerRef.current !== null) {
      return;
    }
    setCancelVisible(false);
    cancelCloseTimerRef.current = window.setTimeout(() => {
      cancelCloseTimerRef.current = null;
      setCancelTarget(null);
      window.requestAnimationFrame(() =>
        cancelTriggerRef.current?.focus(),
      );
    }, softFocusCloseDelay());
  }, [cancelTarget]);

  useEffect(() => {
    if (!cancelTarget) return;
    let revealFrame: number | null = null;
    const mountFrame = window.requestAnimationFrame(() => {
      revealFrame = window.requestAnimationFrame(() => {
        setCancelVisible(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(mountFrame);
      if (revealFrame !== null) window.cancelAnimationFrame(revealFrame);
    };
  }, [cancelTarget]);

  useEffect(() => () => {
    if (cancelCloseTimerRef.current !== null) {
      window.clearTimeout(cancelCloseTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (!cancelTarget) return;
    cancelKeepRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCancelModal();
        return;
      }
      if (event.key !== 'Tab' || !cancelDialogRef.current) return;
      const focusable = Array.from(
        cancelDialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], select, [tabindex]:not([tabindex="-1"])',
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
  }, [cancelTarget, closeCancelModal]);

  const cancelLegacyInvite = async () => {
    if (
      !wallet ||
      !cancelTarget ||
      cancelTarget.status !== 'PENDING_ACCEPTANCE' ||
      cancelTarget.inviteeAddress
    ) {
      return;
    }

    clearFeedback();
    setLoading(true);
    try {
      const response = await fetch(
        `/api/invites/${cancelTarget.code}/cancel`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ inviterAddress: wallet }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? t.cancelError);
      }
      closeCancelModal();
      showFeedback('success', t.cancelled);
      await load();
    } catch (error) {
      showFeedback(
        'error',
        error instanceof Error ? error.message : t.genericError,
      );
    } finally {
      setLoading(false);
    }
  };

  const releaseAcceptedInvite = async () => {
    if (!wallet || !cancelTarget?.inviteeAddress || loading) return;
    const requestWallet = wallet;
    const code = cancelTarget.code;
    // Only the authenticated owner's private fixture can take this path.
    // Never POST a synthetic code to the live release/reward endpoint.
    const isCanaryDemoRelease = Boolean(canaryHomeDisplay &&
      sameWallet(canaryHomeDisplay.wallet, requestWallet) &&
      canaryHomeDisplay.invitations.some((invite) =>
        invite.code === code && invite.inviteSlot === 1 &&
        !missionFlags(invite).every(Boolean)));
    if (isCanaryDemoRelease) {
      if (!releaseCanarySlotDemo(requestWallet, 1)) return;
      setCanaryHomeDisplay((current) => current &&
        sameWallet(current.wallet, requestWallet)
          ? { ...current, invitations: current.invitations.filter((invite) => invite.code !== code) }
          : current);
      closeCancelModal();
      showFeedback('success', releaseCopy.success);
      return;
    }
    // Never submit a visual-only fixture code if its owner overlay went stale.
    if (code.startsWith('CANARY_VISUAL_ONLY_')) {
      closeCancelModal();
      showFeedback('error', releaseCopy.error);
      return;
    }
    clearFeedback();
    setLoading(true);
    try {
      const response = await fetch(
        `/api/invites/${encodeURIComponent(code)}/release`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ inviterAddress: requestWallet }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(
          response.status === 409
            ? releaseCopy.error
            : data.error ?? releaseCopy.error,
        );
      }
      if (!sameWallet(activeWalletRef.current, requestWallet)) return;
      closeCancelModal();
      showFeedback('success', releaseCopy.success);
      await load(true);
    } catch (error) {
      if (!sameWallet(activeWalletRef.current, requestWallet)) return;
      // Errors must be visible above the dialog, not hidden by its backdrop.
      closeCancelModal();
      showFeedback(
        'error',
        error instanceof Error ? error.message : releaseCopy.error,
      );
      await load(true);
    } finally {
      if (sameWallet(activeWalletRef.current, requestWallet)) {
        setLoading(false);
      }
    }
  };

  function selectInvite(invite: InviteRecord, trigger: HTMLButtonElement) {
    cancelTriggerRef.current = trigger;
    setCancelVisible(false);
    setCancelTarget(invite);
  }
  function copyLegacy(invite: InviteRecord) {
    void copyUrl(legacyInviteUrl(invite), 'legacy_invite');
  }

  return (
    <main className={`screen gh${activeTab === 'guide' ? ' networkScreen' : ''}`}>
      <AppHeader
        locale={locale}
        wallet={wallet}
        rewardShareUrl={referralLinkVerified ? rewardShareUrl : ''}
        languageAria={t.languageAria}
        walletAria={t.walletAria}
        onLocaleChange={changeLocale}
        onWalletOpen={() => {
          clearFeedback();
          openWallet();
        }}
      />

      {activeTab==='home'&&wallet&&<MyMission key={wallet} {...{wallet,locale}}/>}
      {activeTab === 'home' ? (
        <section className="missionCard">
          {showPreviewClaims && wallet && <MultilevelClaims onDemand={setDemand} key={wallet} wallet={wallet} locale={locale} />}

          <div className="inviteCard">
            <div className="missionCopy">
              <h1>{wallet ? gameCopy(locale).homeTitle : firstScreenCopy(locale)[0]}</h1>
            </div>
            {!wallet ? (
              <>
                <InviteSteps locale={locale} />
                <button
                  type="button"
                  className="primaryAction"
                  disabled={isWalletModalOpen}
                  onClick={() => {
                    clearFeedback();
                    openWallet();
                  }}
                >
                  {isWalletModalOpen ? t.connecting : t.connectStart}
                </button>
              </>
            ) : referralLinkFailed && !referralLink ? (
              <p className="linkErrorCard" role="status">{t.loadError}</p>
            ) : (
              <div className="linkActions">
                <button
                  type="button"
                  className="primaryAction"
                  disabled={!referralLinkVerified || !permanentInviteUrl}
                  onClick={() => void shareUrl(permanentInviteUrl)}
                >
                  <GameIcon name="share" size={22} />{t.shareInvite}
                </button>
                <button
                  type="button"
                  className="secondaryAction"
                  aria-label={t.copyLink}
                  title={t.copyLink}
                  disabled={!referralLinkVerified || !permanentInviteUrl}
                  onClick={() => void copyUrl(permanentInviteUrl)}
                >
                  <GameIcon name="copy" size={22} />
                </button>
              </div>
            )}
          </div>

          {previewV2?<PreviewRoundPool onTab={changeTab} locale={locale}/>:<PublicRewardForecastCard locale={locale} initialForecast={initialRewardForecast} />}

          {wallet ? (
            <>
              {invitesReady ? (
                <div className="slotsBlock">
                  <div className="slotsHeading">
                    <strong>{referral.slotsLabel}</strong>
                    {previewV2 && demand && demand.wallet===wallet && demand.count>0 &&
                      <small>{fill(roundRewardCopy(locale).waiting,demand.count)}</small>}
                    <span>{displayedSlotInvites.size}/2</span>
                  </div>
                  <FriendSlot
                    number={1}
                    invite={displayedSlotInvites.get(1)}
                    copy={referral}
                    progressCopy={progressCopy}
                    onShare={() => void shareUrl(permanentInviteUrl)}
                    shareDisabled={!referralLinkVerified || !permanentInviteUrl}
                    onCopyLegacy={copyLegacy}
                    onCancelLegacy={selectInvite}
                    copyLabel={t.copyLink}
                    cancelLabel={t.cancelInvite}
                    releaseLabel={releaseCopy.confirm}
                    canaryReleaseEnabled={showingCanarySlots}
                    locale={locale}
                    onReleaseInvite={(invite, trigger) => selectInvite(invite, trigger)}
                  />
                  <FriendSlot
                    number={2}
                    invite={displayedSlotInvites.get(2)}
                    copy={referral}
                    progressCopy={progressCopy}
                    onShare={() => void shareUrl(permanentInviteUrl)}
                    shareDisabled={!referralLinkVerified || !permanentInviteUrl}
                    onCopyLegacy={copyLegacy}
                    onCancelLegacy={selectInvite}
                    copyLabel={t.copyLink}
                    cancelLabel={t.cancelInvite}
                    releaseLabel={releaseCopy.confirm}
                    canaryReleaseEnabled={showingCanarySlots}
                    locale={locale}
                    onReleaseInvite={(invite, trigger) => selectInvite(invite, trigger)}
                  />
                </div>
              ) : (
                <div className="slotsBlock slotsSkeleton" aria-hidden="true">
                  <div className="slotsHeading">
                    <strong>{referral.slotsLabel}</strong>
                    <span>—/2</span>
                  </div>
                  <div className="slotSkeleton" />
                  <div className="slotSkeleton" />
                </div>
              )}
            </>
          ) : null}

          {outstandingRewards.length > 0 ? (
            <section className="rewardsPanel">
              <div className="rewardsHeading">
                <div>
                  <span className="rewardIcon"><GameIcon name="gift" size={20} /></span>
                  <div>
                    <strong>{progressCopy.rewardsTitle}</strong>
                    <small>{progressCopy.rewardsCount(outstandingRewards.length)}</small>
                  </div>
                </div>
              </div>

              <div className="rewardList">
                {outstandingRewards.map((invite) => {
                  const claimAmount =
                    invite.rewardClaimAmountWei
                      ? formatB3trWei(
                          invite.rewardClaimAmountWei,
                        )
                      : '—';
                  const promotionAmount = formatPositiveB3trWei(invite.rewardPromotionAmountWei);
                  const recoveryOffset = invite.rewardRecoveryOffsetWei
                    ? formatB3trWei(invite.rewardRecoveryOffsetWei)
                    : null;
                  const waiting = invite.rewardQueueStatus === 'AWAITING_CLAIM';
                  const processing =
                    invite.rewardQueueStatus === 'QUEUED' ||
                    invite.rewardQueueStatus === 'ASSIGNED';
                  const pending = claimPendingCode === invite.code;

                  return (
                    <article key={invite.code} className={`rewardItem${processing ? ' processing' : ''}`}>
                      <div className="rewardMeta">
                        <small>
                          {invite.inviteeAddress
                            ? nodeWallet(invite.inviteeAddress)
                            : invite.code}
                        </small>
                        <strong>{progressCopy.fixedReward} · {claimAmount} B3TR</strong>
                        {promotionAmount ? (
                          <span className="rewardAdjustmentMeta">X +{promotionAmount} B3TR</span>
                        ) : null}
                        {recoveryOffset ? (
                          <span className="rewardAdjustmentMeta">
                            {rewardAdjustedCopy(locale).title} · -{recoveryOffset} B3TR
                          </span>
                        ) : null}
                      </div>
                      {waiting ? (
                        <button
                          type="button"
                          className="claimButton"
                          disabled={Boolean(claimPendingCode) || !invite.rewardClaimAmountWei}
                          onClick={() => void claimReward(invite)}
                        >
                          {pending ? progressCopy.claiming : progressCopy.claimReward}
                        </button>
                      ) : processing ? (
                        <TransferStatus inviteCode={invite.code} wallet={wallet||''} copy={progressCopy} locale={locale} rewardShareUrl={referralLinkVerified?rewardShareUrl:''}/>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          ) : null}
          {referralLinkVerified && rewardShareUrl ? (
            <RewardPaidXFollowups invites={invites} locale={locale} rewardShareUrl={rewardShareUrl} />
          ) : null}
        </section>
      ) : activeTab === 'guide' ? (
        <div className="networkTabViewport">
          <AppGuide locale={locale} />
        </div>
      ) : activeTab === 'leaderboard' ? (
        previewV2?<PreviewRanks locale={locale} wallet={wallet}/>:<PublicLeaderboard locale={locale} wallet={wallet} />
      ) : (
        <AppSettings
          locale={locale}
          wallet={wallet}
          isWalletActionPending={isWalletActionPending}
          onLocaleChange={changeLocale}
          onConnect={openWallet}
          onConnectAnother={connectAnotherWallet}
          onDisconnect={disconnectWallet}
        />
      )}

      {cancelTarget ? (
        <div
          className="modalBackdrop veinviteSoftFocusBackdrop"
          data-open={cancelVisible ? 'true' : 'false'}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeCancelModal();
          }}
        >
          <div
            ref={cancelDialogRef}
            className="modalCard veinviteSoftFocusPanel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-dialog-title"
            aria-describedby="cancel-dialog-description"
          >
              <div className="warningIcon">!</div>
              <h2 id="cancel-dialog-title">
                {cancelTarget.inviteeAddress ? releaseCopy.title : t.cancelTitleWaiting}
              </h2>
              <p id="cancel-dialog-description">
                {cancelTarget.inviteeAddress ? releaseCopy.description : t.cancelDescriptionWaiting}
              </p>
              <button
                ref={cancelKeepRef}
                type="button"
                className="primaryAction"
                onClick={closeCancelModal}
              >
                {t.keepInvite}
              </button>
              <button
                type="button"
                className="cancelConfirm"
                disabled={loading}
                onClick={() => void (
                  cancelTarget.inviteeAddress
                    ? releaseAcceptedInvite()
                    : cancelLegacyInvite()
                )}
              >
                {cancelTarget.inviteeAddress ? releaseCopy.confirm : t.confirmCancel}
              </button>
          </div>
        </div>
      ) : null}

      <style>{SOFT_FOCUS_MOTION_CSS}</style>

      <TransientSnackbar
        feedback={feedback}
        locale={locale}
        closeLabel={NOTIFICATION_COPY[locale].closeAria}
        onDismiss={dismissFeedback}
      />

      <AppBottomNavigation
        activeTab={activeTab}
        locale={locale}
        onChange={changeTab}
      />

      <style jsx>{`
        .screen { min-height:100svh; box-sizing:border-box; padding:22px 16px calc(76px + var(--gx-nav-gap)); color:var(--gx-ink); background:var(--gx-bg); }
        .screen.networkScreen { height:100svh; min-height:100svh; overflow:hidden; overscroll-behavior:none; display:flex; flex-direction:column; }
        .networkTabViewport { width:min(100%,520px); max-height:720px; min-height:0; margin:0 auto; flex:1 1 auto; display:flex; }
        .networkTabViewport :global(.networkHubShell) { width:100%; height:100%; min-height:0; display:flex; }
        .networkTabViewport :global(.networkCanvasPage) { flex:1 1 auto; min-height:0; }
      `}</style>
    </main>
  );
}
