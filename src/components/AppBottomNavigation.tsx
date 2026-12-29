'use client';

import {
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { NAV_COPY } from '@/lib/i18n/navCopy';
import { NETWORK_COPY } from '@/lib/i18n/networkCopy';
import type { Locale, SupportedLocale } from '@/lib/i18n/locales';
import type { PublicLeaderboardResponse } from '@/lib/types';
import {
  getCachedPublicLeaderboard,
  prefetchPublicLeaderboard,
} from '@/lib/leaderboardClientCache';
import {
  getCachedNetworkSummary,
  prefetchNetworkSummary,
} from '@/lib/networkSummaryClientCache';
import { prefetchNetworkRoot } from '@/lib/networkRootClientCache';
import {
  keptPanel,
  ranksQuery,
  statsQuery,
  warmPanel,
} from '@/lib/rewards/previewPanelCache';
import { HomeGuideInfoPortal } from './HomeGuideInfoPortal';
import { LeaderboardAvatarWarmup } from './LeaderboardAvatarWarmup';
import { LeaderboardImpactInfoPortal } from './LeaderboardImpactInfoPortal';
import { PreviewV2 } from './PreviewV2';
import { useActiveWallet } from './WalletControl';

// Keep the legacy `guide` tab key while Network is only a Coming Soon surface.
// This preserves the existing analytics/database contract until the real
// Network experience is launched. The user-facing label and content are Network.
export type AppTab = 'home' | 'guide' | 'leaderboard' | 'settings';

const TABS: AppTab[] = ['home', 'guide', 'leaderboard', 'settings'];
const IDLE_LAZY_TABS: AppTab[] = ['settings'];
const TAB_CONTENT_SELECTORS: Record<AppTab, string> = {
  home: '.missionCard',
  guide: '.networkCard',
  leaderboard:
    '[data-tab-content], .leaderboardPage > .impactCard, .leaderboardPage > .rankingCard, .leaderboardPage > .leaderboardInlineError',
  settings: '.settingsPage > header, .settingsPage > .settingsCard',
};
const TAB_ENTER_DURATION_MS = 160;
const NAV_INDICATOR_DURATION_MS = 210;
const NAV_INDICATOR_EASING = 'cubic-bezier(.22,1,.36,1)';
// The ranking usually answers sooner. A slow connection opens the tab anyway.
const RANKING_WAIT_MS = 350;
const APP_READY_EVENT = 'veinvite-app-ready';
const STARTUP_PREFETCH_IDLE_TIMEOUT_MS = 1_200;

type IdleCapableWindow = Window & {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number },
  ) => number;
  cancelIdleCallback?: (id: number) => void;
};

function preloadTabModule(tab: AppTab) {
  if (tab === 'guide') {
    return import('./AppGuide');
  }
  if (tab === 'leaderboard') {
    return import('./PublicLeaderboard');
  }
  if (tab === 'settings') {
    return import('./AppSettings');
  }
  return Promise.resolve();
}

function reportAnalyticsView(tab: AppTab) {
  window.dispatchEvent(
    new CustomEvent('veinvite-analytics-view', {
      detail: tab,
    }),
  );
}

export function AppBottomNavigation({
  activeTab,
  locale,
  onChange,
}: {
  activeTab: AppTab;
  locale: Locale;
  onChange: (tab: AppTab) => void;
}) {
  const labels = NAV_COPY[locale];
  const network = NETWORK_COPY[locale as SupportedLocale];
  const wallet = useActiveWallet();
  const roundRanking = useContext(PreviewV2);
  const navigationRequestRef = useRef(0);
  const pendingMotionTabRef = useRef<AppTab | null>(null);
  const navigationTrackRef = useRef<HTMLDivElement | null>(null);
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  const buttonRefs = useRef<Record<AppTab, HTMLButtonElement | null>>({
    home: null,
    guide: null,
    leaderboard: null,
    settings: null,
  });
  const indicatorInitializedRef = useRef(false);
  const [visualTab, setVisualTab] = useState<AppTab>(activeTab);
  const [leaderboardAvatarAddresses, setLeaderboardAvatarAddresses] =
    useState<string[]>(() => wallet ? [wallet] : []);
  const visualTabRef = useRef<AppTab>(activeTab);

  const setVisualTarget = useCallback((tab: AppTab) => {
    visualTabRef.current = tab;
    setVisualTab(tab);
  }, []);

  const rememberLeaderboardAvatarTargets = useCallback((
    data: PublicLeaderboardResponse,
  ) => {
    const addresses = data.leaders
      .slice(0, 5)
      .map((entry) => entry.walletAddress.toLowerCase());
    if (wallet) addresses.push(wallet.toLowerCase());
    setLeaderboardAvatarAddresses(Array.from(new Set(addresses)).slice(0, 6));
  }, [wallet]);

  const warmRoundRanking = useCallback(async () => {
    const query = ranksQuery(false, false);
    await warmPanel(query);
    const rows = (keptPanel(query)?.data as { rows?: { id: string }[] } | undefined)
      ?.rows ?? [];
    const addresses = rows.slice(0, 5).map((row) => row.id.toLowerCase());
    if (wallet) addresses.push(wallet.toLowerCase());
    if (addresses.length > 0) {
      setLeaderboardAvatarAddresses(Array.from(new Set(addresses)));
    }
  }, [wallet]);

  const warmLeaderboard = useCallback(async () => {
    const data = await prefetchPublicLeaderboard(null);
    rememberLeaderboardAvatarTargets(data);
    return data;
  }, [rememberLeaderboardAvatarTargets]);

  const positionIndicator = useCallback((tab: AppTab, animate: boolean) => {
    const track = navigationTrackRef.current;
    const indicator = indicatorRef.current;
    const button = buttonRefs.current[tab];
    if (!track || !indicator || !button) return;

    const trackRect = track.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const reduceMotion =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const shouldAnimate = animate && !reduceMotion;

    indicator.style.transition = shouldAnimate
      ? `transform ${NAV_INDICATOR_DURATION_MS}ms ${NAV_INDICATOR_EASING}, width ${NAV_INDICATOR_DURATION_MS}ms ${NAV_INDICATOR_EASING}, height ${NAV_INDICATOR_DURATION_MS}ms ${NAV_INDICATOR_EASING}`
      : 'none';
    indicator.style.width = `${buttonRect.width}px`;
    indicator.style.height = `${buttonRect.height}px`;
    indicator.style.transform = `translate3d(${buttonRect.left - trackRect.left - track.clientLeft}px, ${buttonRect.top - trackRect.top - track.clientTop}px, 0)`;
    indicator.dataset.ready = 'true';
  }, []);

  useEffect(() => {
    let cancelled = false;
    let prefetchStarted = false;
    let idleId: number | null = null;
    let fallbackTimer = 0;
    const idleWindow = window as IdleCapableWindow;

    const runModulePrefetch = () => {
      if (cancelled || prefetchStarted) return;
      prefetchStarted = true;

      // These are secondary screens, not prerequisites for Home. Start their
      // code/data warmups once the browser is idle so startup input and paint
      // are not competing with leaderboard/network fetches and heavy chunks.
      // Tapping a tab still triggers immediate on-demand preparation.
      void Promise.allSettled(
        [...IDLE_LAZY_TABS, 'leaderboard', 'guide'].map((tab) =>
          preloadTabModule(tab as AppTab)
        ),
      );
      if (roundRanking) void warmRoundRanking();
      else void warmLeaderboard().catch(() => undefined);
      if (wallet) {
        if (roundRanking) void warmPanel(statsQuery(wallet, wallet));
        void prefetchNetworkSummary(wallet).catch(() => undefined);
        void prefetchNetworkRoot(wallet).catch(() => undefined);
      }
    };

    const scheduleModulePrefetch = () => {
      if (
        cancelled ||
        prefetchStarted ||
        idleId !== null ||
        fallbackTimer !== 0
      ) {
        return;
      }

      if (typeof idleWindow.requestIdleCallback === 'function') {
        idleId = idleWindow.requestIdleCallback(
          () => {
            idleId = null;
            runModulePrefetch();
          },
          { timeout: STARTUP_PREFETCH_IDLE_TIMEOUT_MS },
        );
        return;
      }

      fallbackTimer = window.setTimeout(() => {
        fallbackTimer = 0;
        runModulePrefetch();
      }, STARTUP_PREFETCH_IDLE_TIMEOUT_MS);
    };

    const onAppReady = () => {
      if (cancelled) return;
      // Home first: release the first interactive paint before starting
      // secondary-tab bundles, public ranking or network warmups.
      scheduleModulePrefetch();
    };

    if (
      document.documentElement.dataset.veinviteAppReady === 'true'
    ) {
      onAppReady();
    } else {
      window.addEventListener(
        APP_READY_EVENT,
        onAppReady,
        { once: true },
      );
    }

    return () => {
      cancelled = true;
      window.removeEventListener(APP_READY_EVENT, onAppReady);
      window.clearTimeout(fallbackTimer);
      if (idleId !== null && idleWindow.cancelIdleCallback) {
        idleWindow.cancelIdleCallback(idleId);
      }
    };
  }, [wallet, roundRanking, warmRoundRanking, warmLeaderboard]);

  useEffect(() => {
    // A wallet change invalidates any personalization or Network readiness work
    // that was started for the previous wallet. Active-tab changes also close
    // the same race for rapid navigation so late promises cannot commit tabs.
    navigationRequestRef.current += 1;
    pendingMotionTabRef.current = null;
    setVisualTarget(activeTab);
  }, [activeTab, wallet, setVisualTarget]);

  useLayoutEffect(() => {
    positionIndicator(visualTab, indicatorInitializedRef.current);
    indicatorInitializedRef.current = true;
  }, [positionIndicator, visualTab]);

  useEffect(() => {
    const track = navigationTrackRef.current;
    if (!track) return;

    let frame = 0;
    const syncWithoutMotion = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        positionIndicator(visualTabRef.current, false);
      });
    };

    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(syncWithoutMotion)
      : null;
    observer?.observe(track);
    TABS.forEach((tab) => {
      const button = buttonRefs.current[tab];
      if (button) observer?.observe(button);
    });
    window.addEventListener('resize', syncWithoutMotion);

    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', syncWithoutMotion);
    };
  }, [positionIndicator]);

  useLayoutEffect(() => {
    const pendingTab = pendingMotionTabRef.current;
    if (pendingTab !== activeTab) return;

    pendingMotionTabRef.current = null;
    if (
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const targets = Array.from(
      document.querySelectorAll<HTMLElement>(
        TAB_CONTENT_SELECTORS[activeTab],
      ),
    );
    if (targets.length < 1) return;

    const animations = targets
      .filter((target) => typeof target.animate === 'function')
      .map((target) =>
        target.animate(
          [
            { opacity: 0, transform: 'translateY(5px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          {
            duration: TAB_ENTER_DURATION_MS,
            easing: 'cubic-bezier(.2,.8,.2,1)',
          },
        ),
      );

    return () => {
      animations.forEach((animation) => animation.cancel());
    };
  }, [activeTab]);

  const warmTab = (tab: AppTab) => {
    void preloadTabModule(tab).catch(() => undefined);
    if (tab === 'leaderboard') {
      if (roundRanking) void warmRoundRanking();
      else void warmLeaderboard().catch(() => undefined);
    } else if (tab === 'guide' && wallet) {
      if (roundRanking) void warmPanel(statsQuery(wallet, wallet));
      void prefetchNetworkSummary(wallet).catch(() => undefined);
      void prefetchNetworkRoot(wallet).catch(() => undefined);
    }
  };

  const prepareTabForNavigation = (tab: AppTab): Promise<void> => {
    const moduleReady = preloadTabModule(tab).then(() => undefined);

    if (tab === 'guide' && wallet) {
      const cachedNetworkSummary = getCachedNetworkSummary(wallet);
      if (cachedNetworkSummary) {
        void prefetchNetworkSummary(wallet, { force: true }).catch(() => undefined);
      } else {
        void prefetchNetworkSummary(wallet).catch(() => undefined);
      }
      // Network itself owns an immediate warmed/provisional first paint.
      // Never make the tab tap wait for summary or graph data.
      void prefetchNetworkRoot(wallet).catch(() => undefined);
      return moduleReady;
    }

    if (tab !== 'leaderboard') {
      return moduleReady;
    }

    if (roundRanking) {
      if (keptPanel(ranksQuery(false, false))) return Promise.resolve();
      return Promise.race([
        warmRoundRanking(),
        new Promise<void>((resolve) => {
          window.setTimeout(resolve, RANKING_WAIT_MS);
        }),
      ]);
    }

    const cachedPublicLeaderboard = getCachedPublicLeaderboard(null);
    if (cachedPublicLeaderboard) {
      rememberLeaderboardAvatarTargets(cachedPublicLeaderboard);
      // A session seed is already sufficient for the first useful paint. Keep
      // it visible and revalidate silently instead of making the tap wait.
      void warmLeaderboard().catch(() => undefined);
      return moduleReady;
    }

    // A truly first-ever session has no seed. Wait only for the anonymous
    // public ranking, never the current wallet's private personalization.
    return Promise.all([
      moduleReady,
      warmLeaderboard(),
    ]).then(() => undefined);
  };

  const commitTab = (tab: AppTab, requestId: number) => {
    if (navigationRequestRef.current !== requestId) return;

    // HomeClient also normalizes scroll position on a tab change. Do it here
    // synchronously first so its legacy smooth-scroll call has no distance to
    // animate across after a large content-height swap on desktop browsers.
    if (window.scrollY !== 0) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }

    // A first render of a code-split tab can briefly suspend even after its
    // chunk promise resolves. Mark the update as a React transition so the
    // currently visible tab stays painted until the next tab is actually ready
    // instead of revealing the root dark background for a frame.
    startTransition(() => {
      onChange(tab);
    });
    reportAnalyticsView(tab);
  };

  const selectTab = (tab: AppTab) => {
    const requestId = ++navigationRequestRef.current;

    if (tab === activeTab) {
      // A second tap on the current tab cancels any older lazy-tab request and
      // brings an in-flight visual indicator back to the page that is still
      // actually active.
      pendingMotionTabRef.current = null;
      setVisualTarget(activeTab);
      return;
    }

    // Give immediate touch feedback while the requested tab finishes warming.
    // aria-current remains tied to activeTab below, so accessibility state only
    // changes after the real page has committed.
    setVisualTarget(tab);
    pendingMotionTabRef.current = tab;
    if (tab === 'home') {
      commitTab(tab, requestId);
      return;
    }

    void prepareTabForNavigation(tab)
      .then(() => commitTab(tab, requestId))
      // Keep navigation fail-open. If a readiness endpoint itself is down, the
      // destination's existing error/retry surface remains reachable instead of
      // trapping the user on the previous tab forever.
      .catch(() => commitTab(tab, requestId));
  };

  return (
    <>
      <LeaderboardAvatarWarmup addresses={leaderboardAvatarAddresses} />
      {activeTab === 'home' ? (
        <HomeGuideInfoPortal locale={locale} />
      ) : null}
      {activeTab === 'leaderboard' ? (
        <LeaderboardImpactInfoPortal locale={locale} />
      ) : null}
      <nav
        className="bottomNavigation"
        data-veinvite-active-tab={activeTab}
        data-veinvite-visual-tab={visualTab}
        aria-label={labels.ariaLabel}
        onContextMenu={(event) => event.preventDefault()}
        onDragStart={(event) => event.preventDefault()}
      >
        <div ref={navigationTrackRef}>
          <span
            ref={indicatorRef}
            className="activeIndicator"
            aria-hidden="true"
          />
          {TABS.map((tab) => (
            <button
              key={tab}
              ref={(node) => {
                buttonRefs.current[tab] = node;
              }}
              type="button"
              title={tab === 'guide' ? network.navLabel : labels[tab]}
              data-veinvite-tab={tab}
              className={visualTab === tab ? 'visualActive' : ''}
              aria-current={activeTab === tab ? 'page' : undefined}
              onPointerEnter={tab === 'home' ? undefined : () => warmTab(tab)}
              onFocus={tab === 'home' ? undefined : () => warmTab(tab)}
              onPointerDown={tab === 'home' ? undefined : () => warmTab(tab)}
              onClick={() => selectTab(tab)}
            >
              <span className="navIcon" aria-hidden="true">
                <NavIcon name={tab} />
              </span>
              <span className="navLabel">
                {tab === 'guide' ? network.navLabel : labels[tab]}
              </span>
            </button>
          ))}
        </div>

        <style jsx>{`
          /* A see-through capsule that floats over the page; only the capsule takes taps. */
          .bottomNavigation { position: fixed; z-index: 90; right: 0; bottom: var(--gx-nav-gap); left: 0; padding: 0 16px; pointer-events: none; }
          .bottomNavigation > div { position: relative; width: 100%; max-width: 320px; min-height: 52px; margin: 0 auto; padding: 4px; box-sizing: border-box; display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); isolation: isolate; border: 1px solid var(--gx-nav-rim); border-radius: 28px; background: var(--gx-nav-solid); box-shadow: 0 6px 24px rgb(0 0 0 / .22); pointer-events: auto; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
          @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
            .bottomNavigation > div { background: var(--gx-nav-glass); -webkit-backdrop-filter: blur(20px) saturate(1.6); backdrop-filter: blur(20px) saturate(1.6); }
          }
          .activeIndicator { position: absolute; z-index: 0; top: 0; left: 0; border-radius: 24px; background: var(--gx-nav-mark); opacity: 0; pointer-events: none; }
          .activeIndicator[data-ready='true'] { opacity: 1; }
          button { position: relative; z-index: 1; width: 100%; min-width: 0; min-height: 42px; padding: 0; display: grid; grid-template-columns: minmax(0,1fr); grid-template-rows: 25px; justify-items: center; align-content: center; border: 0; border-radius: 24px; background: transparent; color: var(--gx-ink); font: inherit; cursor: pointer; transition: color 180ms ease, transform 90ms ease; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
          /* The whole height of the capsule can be tapped. */
          button::after { content: ''; position: absolute; inset: -5px 0; }
          button:active { transform: scale(.94); }
          .navIcon { width: 25px; height: 25px; display: block; line-height: 0; }
          /* Read aloud, not shown: the four pictures speak for themselves. */
          .navLabel { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
          button.visualActive { color: var(--gx-gold-text); }
          .navIcon :global(svg) { display: block; width: 25px; height: 25px; }
          @media (max-width: 360px) { .bottomNavigation { padding: 0 10px; } }
          @media (prefers-reduced-transparency: reduce) { .bottomNavigation > div { background: var(--gx-nav-solid); -webkit-backdrop-filter: none; backdrop-filter: none; } }
          @media (prefers-reduced-motion: reduce) {
            .activeIndicator { transition: none !important; }
            button { transition: none; }
            button:active { transform: none; }
          }
        `}</style>
      </nav>
    </>
  );
}

function NavIcon({ name }: { name: AppTab }) {
  const common = {
    width: 24,
    height: 24,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };

  if (name === 'home') {
    return <svg {...common}><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10" /><path d="M9 20v-6h6v6" /></svg>;
  }
  if (name === 'guide') {
    return <svg {...common}><circle cx="12" cy="4.7" r="2.7" /><path d="M7.3 12.2a4.7 4.7 0 0 1 9.4 0z" /><path d="M12 12.2v3M5 18v-1.5a1.3 1.3 0 0 1 1.3-1.3h11.4a1.3 1.3 0 0 1 1.3 1.3V18" /><circle cx="5" cy="20" r="2" /><circle cx="19" cy="20" r="2" /></svg>;
  }
  if (name === 'leaderboard') {
    return <svg {...common}><path d="M8 21h8" /><path d="M12 17v4" /><path d="M7 4h10v4a5 5 0 0 1-10 0z" /><path d="M7 6H4v1a4 4 0 0 0 4 4" /><path d="M17 6h3v1a4 4 0 0 1-4 4" /></svg>;
  }
  return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1V21H9.55v-.1A1.7 1.7 0 0 0 8.5 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4.1 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1-.4H2.4V9.55h.1A1.7 1.7 0 0 0 4.1 8.5a1.7 1.7 0 0 0-.34-1.88l-.06-.06L6.56 3.7l.06.06A1.7 1.7 0 0 0 8.5 4.1a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1V2.4h4.05v.1A1.7 1.7 0 0 0 15 4.1a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06.06A1.7 1.7 0 0 0 19.4 8.5a1.7 1.7 0 0 0 .6 1 1.7 1.7 0 0 0 1 .4h.1v4.05H21a1.7 1.7 0 0 0-1.6 1.05Z" /></svg>;
}
