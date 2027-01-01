'use client';

import { NetworkBranchCache } from '@/lib/networkBranchCache';
import { publicNetworkJson } from '@/lib/memberScreenWaits';
import { OverviewGlyph, SearchGlyph } from './NetworkGlyphs';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { useVechainDomain } from '@vechain/vechain-kit';

import {
  formatVechainDomainLabel,
  readCachedLeaderboardDomainSuggestions,
  type CachedLeaderboardDomainSuggestion,
} from '@/lib/leaderboardDomainCache';
import { NETWORK_CANARY_UI_COPY } from '@/lib/i18n/networkCanaryUiCopy';
import { NETWORK_CANVAS_CONTROL_COPY } from '@/lib/i18n/networkCanvasControlCopy';
import { NETWORK_EXPERIENCE_COPY } from '@/lib/i18n/networkExperienceCopy';
import { NETWORK_EXPLORE_COPY } from '@/lib/i18n/networkExploreCopy';
import { NETWORK_HUB_COPY } from '@/lib/i18n/networkHubCopy';
import { NETWORK_WORKSPACE_COPY } from '@/lib/i18n/networkWorkspaceCopy';
import { getLocaleDirection } from '@/lib/i18n/locales';
import { NetworkTeam } from './NetworkTeam';
import { NAV_COPY } from '@/lib/i18n/navCopy';
import type { Locale, SupportedLocale } from '@/lib/i18n/locales';
import {
  NETWORK_CANVAS_CENTER_X as CENTER_X,
  NETWORK_CANVAS_HEIGHT as PLANE_H,
  NETWORK_CANVAS_MAX_SCALE as MAX_SCALE,
  NETWORK_CANVAS_MIN_SCALE as MIN_SCALE,
  NETWORK_CANVAS_NODE_ENTER_SCALE as NODE_ENTER_SCALE,
  NETWORK_CANVAS_NODE_HIT_RADIUS as NODE_HIT_RADIUS,
  NETWORK_CANVAS_ROOT_Y as ROOT_Y,
  NETWORK_CANVAS_WHEEL_ENTER_DISTANCE as WHEEL_ENTER_DISTANCE,
  NETWORK_CANVAS_WIDTH as PLANE_W,
  clampNetworkCanvas as clamp,
  isValidNetworkWallet as validWallet,
  networkCanvasCenteredView as publicCenteredView,
  networkCanvasDistance as pointDistance,
  networkCanvasMidpoint as midpoint,
  networkCanvasRootCenteredFittedView as publicRootCenteredFittedView,
  normalizeNetworkWallet as keyWallet,
} from '@/lib/networkCanvasGeometry';
import type {
  PublishedNetworkLayoutSnapshot,
} from '@/lib/networkPublishedLayout';
import {
  toggleWorkspaceGroupCollapsed,
  type NetworkFocusWorkspace,
} from '@/lib/networkWorkspace';
import {
  derivePublicOwnerLayoutView,
} from '@/lib/networkPublicOwnerLayoutView';
import {
  usePublicNetworkSlotRetry,
} from '@/hooks/usePublicNetworkSlotRetry';
import {
  usePublicNetworkResumeRefresh,
} from '@/hooks/usePublicNetworkResumeRefresh';
import {
  PublicNetworkInviteSlotEdges,
  PublicNetworkInviteSlotNodes,
} from './PublicNetworkInviteSlots';
import { NetworkFriendCard } from './NetworkFriendCard';
import { ElasticNetwork } from './ElasticNetwork';
import {
  PublicNetworkOwnerGroups,
} from './PublicNetworkOwnerGroups';
import {
  NetworkWalletIdentity,
  NetworkWalletLabel,
} from './NetworkWalletIdentity';
import { useWalletLauncher } from './WalletControl';

type PublicChild = {
  wallet: string;
  network: number;
  direct: number;
  depth: number;
  live?: boolean;
  friendsLive?: number;
};

type PublicNetworkData = {
  rootWallet: string;
  focusWallet: string;
  focusDepth: number;
  breadcrumb: string[];
  summary: {
    network: number;
    direct: number;
    depth: number;
  };
  children: PublicChild[];
  depthLimitReached: boolean;
  availableSlots?: number;
  availableSlotIds?: Array<1 | 2>;
  slots?: Array<{
    slot: 1 | 2;
    state: 'AVAILABLE' | 'PENDING' | 'IN_PROGRESS';
  }>;
  slotAvailabilityKnown?: boolean;
  publishedLayout?: PublishedNetworkLayoutSnapshot | null;
};

type DiscoveryRoot = {
  wallet: string;
  updatedAt: string | null;
};

type View = { x: number; y: number; scale: number };
type Point = { x: number; y: number };



function shortWallet(wallet: string): string {
  if (wallet.length < 12) return wallet;
  return `0x${wallet.slice(2, 5).toUpperCase()}…${wallet.slice(-3).toUpperCase()}`;
}

function publicEdgePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const bend = Math.sign(dx || 1) * Math.min(58, Math.abs(dx) * 0.16);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1 + dy * 0.22}, ${x2 - bend} ${y1 + dy * 0.78}, ${x2} ${y2}`;
}

function NetworkCountGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="4.5" r="1.8" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="5" cy="14.5" r="1.8" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="15" cy="14.5" r="1.8" stroke="currentColor" strokeWidth="1.4" />
      <path d="M9 6 6 12.7M11 6l3 6.7M6.8 14.5h6.4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

function NetworkGlyph({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="5" r="2.2" />
      <circle cx="6" cy="17" r="2.2" />
      <circle cx="18" cy="17" r="2.2" />
      <path d="M10.8 6.9 7.2 15" />
      <path d="m13.2 6.9 3.6 8.1" />
      <path d="M8.2 17h7.6" />
    </svg>
  );
}

async function jsonRequest<T>(url: string, signal?: AbortSignal): Promise<T> {
  return publicNetworkJson<T>(url, signal);
}

async function fetchDiscovery(signal?: AbortSignal): Promise<DiscoveryRoot[]> {
  const payload = await jsonRequest<{ networks: DiscoveryRoot[] }>('/api/network/public/discover', signal);
  return Array.isArray(payload.networks) ? payload.networks : [];
}

async function requestPublicNetwork(root: string, focus?: string, signal?: AbortSignal): Promise<PublicNetworkData> {
  const params = new URLSearchParams({ wallet: root });
  if (focus && keyWallet(focus) !== keyWallet(root)) params.set('focus', focus);
  return jsonRequest<PublicNetworkData>(`/api/network/public?${params.toString()}`, signal);
}

export function PublicNetworkExplorer({
  locale,
  hasWallet,
  onBack,
  fromLeaderboard = false,
  initialRootWallet = null,
}: {
  locale: Locale;
  hasWallet: boolean;
  onBack: () => void;
  /** The way back leads to the leaderboard instead of the own network. */
  fromLeaderboard?: boolean;
  initialRootWallet?: string | null;
}) {
  const e = NETWORK_EXPLORE_COPY[locale as SupportedLocale];
  const h = NETWORK_HUB_COPY[locale as SupportedLocale];
  const t = NETWORK_EXPERIENCE_COPY[locale as SupportedLocale];
  const { openWallet, isWalletActionPending } = useWalletLauncher();
  const normalizedInitialRoot =
    initialRootWallet && validWallet(initialRootWallet)
      ? keyWallet(initialRootWallet)
      : null;
  const [roots, setRoots] = useState<DiscoveryRoot[]>([]);
  const [loading, setLoading] = useState(!normalizedInitialRoot);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [walletInput, setWalletInput] = useState('');
  const [selectedRoot, setSelectedRoot] = useState<string | null>(
    normalizedInitialRoot,
  );
  const normalizedInput = walletInput.trim().toLowerCase();
  const domainLookupInput =
    normalizedInput.length >= 3 &&
    !validWallet(normalizedInput) &&
    normalizedInput.includes('.')
      ? normalizedInput
      : undefined;
  const { data: lookupDomainInfo, isLoading: lookupDomainLoading } =
    useVechainDomain(domainLookupInput);
  const lookupAddress =
    typeof lookupDomainInfo?.address === 'string'
      ? lookupDomainInfo.address.toLowerCase()
      : '';
  const resolvedLookupWallet = validWallet(normalizedInput)
    ? normalizedInput
    : validWallet(lookupAddress)
      ? lookupAddress
      : null;

  const discoveryRequest = useRef<AbortController | null>(null);
  const loadDiscovery = useCallback(async () => {
    discoveryRequest.current?.abort();
    const controller = new AbortController();
    discoveryRequest.current = controller;
    const signal = controller.signal;
    setLoading(true);
    setErrorCode(null);
    try {
      const next = await fetchDiscovery(signal);
      if (!signal?.aborted) setRoots(next);
    } catch (error) {
      if (!signal?.aborted) setErrorCode((error as Error & { code?: string }).code ?? 'PUBLIC_NETWORK_DISCOVERY_FAILED');
    } finally {
      if (!signal.aborted) setLoading(false);
      if (discoveryRequest.current === controller) discoveryRequest.current = null;
    }
  }, []);

  useEffect(() => {
    if (normalizedInitialRoot) {
      setSelectedRoot(normalizedInitialRoot);
    }
  }, [normalizedInitialRoot]);

  useEffect(() => {
    if (selectedRoot) {
      setLoading(false);
      return;
    }
    void loadDiscovery();
    return () => { discoveryRequest.current?.abort(); discoveryRequest.current = null; };
  }, [loadDiscovery, selectedRoot]);

  if (selectedRoot) {
    return (
      <PublicNetworkCanvas
        key={selectedRoot}
        locale={locale}
        rootWallet={selectedRoot}
        backLabel={fromLeaderboard ? NAV_COPY[locale].leaderboard : e.myNetwork}
        onBack={
          normalizedInitialRoot
            ? onBack
            : () => setSelectedRoot(null)
        }
      />
    );
  }

  const inputValid =
    Boolean(resolvedLookupWallet) && !lookupDomainLoading;
  const disabled = errorCode === 'PUBLIC_NETWORK_DISABLED';

  if (disabled) {
    return (
      <section className="publicState networkCard">
        <div className="stateGlyph"><NetworkGlyph size={34} /></div>
        <h1>{h.maintenanceTitle}</h1>
        <p>{h.maintenanceDescription}</p>
        <button
          type="button"
          className="stateBack"
          onClick={hasWallet ? onBack : openWallet}
          disabled={!hasWallet && isWalletActionPending}
        >{hasWallet ? e.backToMyNetwork : t.connectWallet}</button>
        <PublicStateStyles />
      </section>
    );
  }

  return (
    <section className="publicExplorePage networkCard">
      <header>
        <button type="button" className="backButton" onClick={onBack} aria-label={NETWORK_CANVAS_CONTROL_COPY[locale as SupportedLocale].close}>‹</button>
        <div><span>{e.exploreNetwork}</span><h1>{e.exploreTitle}</h1></div>
      </header>
      <div className="walletLookup">
        <input type="text" value={walletInput} onChange={(event) => setWalletInput(event.target.value)} placeholder={`${e.walletPlaceholder} · .vet`} aria-label={e.walletPlaceholder} dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <button type="button" disabled={!inputValid} onClick={() => { if (resolvedLookupWallet) setSelectedRoot(resolvedLookupWallet); }}>{e.openNetwork}</button>
      </div>
      <div className="publicRoots" aria-busy={loading || undefined}>
        {loading ? <div className="publicLoading"><i /><i /><i /></div> : null}
        {!loading && roots.length > 0 ? roots.map((root) => (
          <button key={root.wallet} type="button" onClick={() => setSelectedRoot(root.wallet)}>
            <span className="miniNetworkIcon"><NetworkGlyph size={22} /></span>
            <strong><NetworkWalletLabel address={root.wallet} /></strong><i aria-hidden="true">›</i>
          </button>
        )) : null}
        {!loading && roots.length === 0 && !errorCode ? <p>{e.noPublicNetworks}</p> : null}
        {errorCode && !disabled ? <><p>{e.maintenance}</p><button type="button" className="retry" onClick={() => void loadDiscovery()}>{t.retry}</button></> : null}
      </div>
      <style jsx>{`
        .publicExplorePage{width:min(100%,520px);box-sizing:border-box;margin:0 auto;padding:18px;border:0!important;background:transparent!important}.publicExplorePage>header{min-height:48px;display:grid;grid-template-columns:40px minmax(0,1fr);align-items:center;gap:10px}.backButton{width:38px;height:38px;border:1px solid var(--gx-line);border-radius:12px;background:transparent;color:var(--gx-sub);font:inherit;font-size:1.35rem;cursor:pointer}.publicExplorePage header span{color:var(--gx-gold-text);font-size:.54rem;font-weight:950;letter-spacing:.08em}.publicExplorePage h1{margin:3px 0 0;color:var(--gx-ink);font-size:1.05rem}.walletLookup{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}.walletLookup input{min-width:0;height:44px;padding:0 12px;border:1px solid var(--gx-line);border-radius:13px;background:var(--gx-bg);color:var(--gx-ink);font:inherit;font-size:.7rem;outline:none}.walletLookup input:focus{border-color:var(--gx-gold-edge)}.walletLookup button{min-width:105px;border:0;border-radius:13px;background:var(--gx-gold);color:var(--gx-on-gold);font:inherit;font-size:.66rem;font-weight:900;cursor:pointer}.walletLookup button:disabled{opacity:.38;cursor:not-allowed}.publicRoots{margin-top:14px;display:grid;gap:7px}.publicRoots>button:not(.retry){min-height:54px;padding:7px 11px;display:grid;grid-template-columns:36px minmax(0,1fr) 20px;align-items:center;gap:9px;border:1px solid var(--gx-line);border-radius:14px;background:transparent;color:var(--gx-ink);font:inherit;text-align:start;cursor:pointer}.publicRoots strong{font-size:.71rem}.publicRoots>button i{color:var(--gx-dim);font-style:normal;font-size:1.1rem}.miniNetworkIcon{width:34px;height:34px;display:grid;place-items:center;border-radius:11px;background:transparent;color:var(--gx-gold-text)}.publicRoots p{margin:18px 4px;color:var(--gx-dim);font-size:.68rem;line-height:1.5}.retry{width:max-content;min-height:38px;padding:0 15px;border:1px solid var(--gx-line);border-radius:11px;background:transparent;color:var(--gx-gold-text);font:inherit;font-size:.65rem;font-weight:900;cursor:pointer}.publicLoading{height:58px;display:flex;align-items:center;justify-content:center;gap:6px}.publicLoading i{width:6px;height:6px;border-radius:50%;background:var(--gx-gold-edge);animation:publicDot 850ms ease-in-out infinite}.publicLoading i:nth-child(2){animation-delay:120ms}.publicLoading i:nth-child(3){animation-delay:240ms}@keyframes publicDot{0%,100%{opacity:.25}50%{opacity:1}}@media(max-width:560px){.publicExplorePage{padding:10px}.walletLookup{grid-template-columns:1fr}.walletLookup button{height:43px}}@media(prefers-reduced-motion:reduce){.publicLoading i{animation:none;opacity:.7}}
      `}</style>
    </section>
  );
}

function PublicStateStyles() {
  return <style jsx>{`.publicState{width:min(100%,520px);box-sizing:border-box;margin:0 auto;padding:34px 22px 30px;border:1px solid var(--gx-line);border-radius:22px;background:transparent;text-align:center}.stateGlyph{width:62px;height:62px;margin:0 auto 16px;display:grid;place-items:center;border:1px solid var(--gx-line);border-radius:50%;background:transparent;color:var(--gx-gold-text)}.publicState h1{margin:0;color:var(--gx-ink);font-size:1.05rem}.publicState p{max-width:410px;margin:9px auto 0;color:var(--gx-dim);font-size:.72rem;line-height:1.55}.stateBack{min-width:180px;min-height:44px;margin-top:18px;border:1px solid var(--gx-line);border-radius:13px;background:transparent;color:var(--gx-gold-text);font:inherit;font-size:.69rem;font-weight:900;cursor:pointer}.stateBack:disabled{opacity:.45;cursor:not-allowed}`}</style>;
}

function PublicNetworkCanvas({
  locale,
  rootWallet,
  onBack,
  backLabel,
}: {
  locale: Locale;
  rootWallet: string;
  onBack: () => void;
  backLabel: string;
}) {
  const e = NETWORK_EXPLORE_COPY[locale as SupportedLocale];
  const h = NETWORK_HUB_COPY[locale as SupportedLocale];
  const t = NETWORK_EXPERIENCE_COPY[locale as SupportedLocale];
  const u = NETWORK_CANARY_UI_COPY[locale as SupportedLocale];
  const w = NETWORK_WORKSPACE_COPY[locale as SupportedLocale];
  const c = NETWORK_CANVAS_CONTROL_COPY[locale as SupportedLocale];
  const profileDirection = getLocaleDirection(locale);
  const root = keyWallet(rootWallet);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cacheRef = useRef(new NetworkBranchCache<PublicNetworkData>());
  const fetchPublicNetwork = useCallback((rootWallet: string, focus?: string, signal?: AbortSignal) =>
    cacheRef.current.read(keyWallet(focus ?? rootWallet),
      () => requestPublicNetwork(rootWallet, focus, signal), signal), []);
  const requestSerialRef = useRef(0);
  const branchRequestRef = useRef<AbortController | null>(null);
  const rootRequestRef = useRef<AbortController | null>(null);
  const suggestionRequestRef = useRef<AbortController | null>(null);
  const bloomTimerRef = useRef<number | null>(null);
  const cameraTimerRef = useRef<number | null>(null);
  const introFitTimerRef = useRef<number | null>(null);
  const pointersRef = useRef<Map<number, Point>>(new Map());
  const singlePointerRef = useRef<Point | null>(null);
  const singlePointerAllowedRef = useRef(false);
  const pinchRef = useRef<{
    startDistance: number;
    startCenter: Point;
    startView: View;
    worldAnchor: Point;
  } | null>(null);
  const pinchCandidateWalletRef = useRef<string | null>(null);
  const pinchEnterIntentRef = useRef<string | null>(null);
  const pinchReturnIntentRef = useRef(false);
  const wheelEnterWalletRef = useRef<string | null>(null);
  const wheelEnterDistanceRef = useRef(0);
  const wheelReturnDistanceRef = useRef(0);
  const suppressClickRef = useRef(false);
  const viewByFocusRef = useRef(new Map<string, View>());
  const returnViewByChildRef = useRef(new Map<string, View>());
  const introRootRef = useRef<string | null>(null);
  const introCancelledRef = useRef(false);
  const overviewAfterReturnRef = useRef(false);
  const slotRetryControllerRef = useRef<AbortController | null>(null);
  const slotRetryAttemptedRef = useRef(new Set<string>());
  const dragDistanceRef = useRef(0);
  const [cacheVersion, setCacheVersion] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [activePath, setActivePath] = useState<string[]>([root]);
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [refreshingBranch, setRefreshingBranch] = useState(false);
  const [bloomWallet, setBloomWallet] = useState<string | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 28, scale: 1 });
  const [cameraTransition, setCameraTransition] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [stageStable, setStageStable] = useState(false);
  const [branchError, setBranchError] = useState(false);
  const [workspaceOverrides, setWorkspaceOverrides] =
    useState<Record<string, NetworkFocusWorkspace>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchState, setSearchState] = useState<
    'idle' | 'loading' | 'found' | 'not-found' | 'error'
  >('idle');
  const [searchMatch, setSearchMatch] = useState<{
    wallet: string;
    path: string[];
  } | null>(null);
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const domainSearchInput =
    normalizedSearch.length >= 3 &&
    !validWallet(normalizedSearch) &&
    normalizedSearch.includes('.')
      ? normalizedSearch
      : undefined;
  const { data: searchDomainInfo, isLoading: searchDomainLoading } =
    useVechainDomain(domainSearchInput);
  const searchDomainAddress =
    typeof searchDomainInfo?.address === 'string'
      ? searchDomainInfo.address.toLowerCase()
      : '';
  const resolvedSearchWallet = validWallet(normalizedSearch)
    ? normalizedSearch
    : validWallet(searchDomainAddress)
      ? searchDomainAddress
      : null;
  const cachedDomainSuggestions = useMemo(
    () => searchOpen ? readCachedLeaderboardDomainSuggestions(normalizedSearch) : [],
    [searchOpen, normalizedSearch],
  );

  const closeSearch = useCallback(() => {
    suggestionRequestRef.current?.abort();
    suggestionRequestRef.current = null;
    setSearchOpen(false);
    setSearchQuery('');
    setSearchState('idle');
    setSearchMatch(null);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const frame = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [searchOpen]);

  const putCache = useCallback((data: PublicNetworkData) => {
    const key = keyWallet(data.focusWallet);
    const previous = cacheRef.current.get(key);
    const next =
      data.slotAvailabilityKnown === false &&
      previous?.slotAvailabilityKnown === true &&
      cacheRef.current.slotsFresh(key)
        ? {
            ...data,
            availableSlots: previous.availableSlots,
            availableSlotIds: previous.availableSlotIds,
            slots: previous.slots,
            slotAvailabilityKnown: true,
          }
        : data;
    if (cacheRef.current.put(key, data, next, data.slotAvailabilityKnown === true)) {
      setCacheVersion((value) => value + 1);
      return true;
    }
    return false;
  }, []);

  const cancelNavigation = useCallback(() => {
    requestSerialRef.current += 1;
    branchRequestRef.current?.abort();
    branchRequestRef.current = null;
    suggestionRequestRef.current?.abort();
    suggestionRequestRef.current = null;
    slotRetryControllerRef.current?.abort();
    slotRetryControllerRef.current = null;
    setPending(null);
    setRefreshingBranch(false);
    setBranchError(false);
    return requestSerialRef.current;
  }, []);

  const bloom = useCallback((wallet: string) => {
    if (bloomTimerRef.current) window.clearTimeout(bloomTimerRef.current);
    setBloomWallet(wallet);
    bloomTimerRef.current = window.setTimeout(() => {
      setBloomWallet((current) => current === wallet ? null : current);
      bloomTimerRef.current = null;
    }, 700);
  }, []);

  const loadRoot = useCallback(async () => {
    const serial = cancelNavigation();
    rootRequestRef.current?.abort();
    const controller = new AbortController();
    rootRequestRef.current = controller;
    const signal = controller.signal;
    setState('loading');
    setErrorCode(null);
    closeSearch();
    setSelected(null);
    viewByFocusRef.current.clear();
    returnViewByChildRef.current.clear();
    slotRetryControllerRef.current?.abort();
    slotRetryControllerRef.current = null;
    slotRetryAttemptedRef.current.clear();
    introRootRef.current = null;
    introCancelledRef.current = false;
    if (introFitTimerRef.current !== null) {
      window.clearTimeout(introFitTimerRef.current);
      introFitTimerRef.current = null;
    }
    if (cameraTimerRef.current !== null) {
      window.clearTimeout(cameraTimerRef.current);
      cameraTimerRef.current = null;
    }
    setCameraTransition(false);
    cacheRef.current.clear();
    try {
      const data = await fetchPublicNetwork(root, undefined, signal);
      if (signal?.aborted || serial !== requestSerialRef.current) return;
      putCache(data);
      setActivePath([root]);
      setWorkspaceOverrides({});
      setState('ready');
      bloom(root);
    } catch (error) {
      if (signal?.aborted || serial !== requestSerialRef.current) return;
      const code = (error as Error & { code?: string }).code ?? 'PUBLIC_NETWORK_LOAD_FAILED';
      setState('error');
      setErrorCode(code);
    } finally {
      if (rootRequestRef.current === controller) rootRequestRef.current = null;
    }
  }, [root, cancelNavigation, closeSearch, bloom, fetchPublicNetwork, putCache]);

  useEffect(() => {
    void loadRoot();
    return () => {
      rootRequestRef.current?.abort();
      rootRequestRef.current = null;
      suggestionRequestRef.current?.abort();
      suggestionRequestRef.current = null;
      branchRequestRef.current?.abort();
      slotRetryControllerRef.current?.abort();
      slotRetryControllerRef.current = null;
      requestSerialRef.current += 1;
      cacheRef.current.clear();
      if (bloomTimerRef.current) window.clearTimeout(bloomTimerRef.current);
      if (cameraTimerRef.current) window.clearTimeout(cameraTimerRef.current);
      if (introFitTimerRef.current) window.clearTimeout(introFitTimerRef.current);
    };
  }, [loadRoot]);

  useEffect(() => {
    if (!searchOpen || state !== 'ready' || normalizedSearch.length < 3) {
      setSearchState('idle');
      setSearchMatch(null);
      return;
    }
    if (domainSearchInput && searchDomainLoading) {
      setSearchState('loading');
      setSearchMatch(null);
      return;
    }
    if (!resolvedSearchWallet) {
      setSearchState('not-found');
      setSearchMatch(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchState('loading');
      setSearchMatch(null);
      try {
        const payload = await fetchPublicNetwork(
          root,
          resolvedSearchWallet,
          controller.signal,
        );
        if (controller.signal.aborted) return;

        for (const focus of payload.breadcrumb.slice(1, -1)) {
          const key = keyWallet(focus);
          if (cacheRef.current.has(key)) continue;
          const parentPayload = await fetchPublicNetwork(
            root,
            key,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          putCache(parentPayload);
        }

        if (!putCache(payload)) {setSearchState('error');return;}
        setSearchMatch({
          wallet: keyWallet(payload.focusWallet),
          path: payload.breadcrumb.map(keyWallet),
        });
        setSearchState('found');
      } catch (error) {
        if (controller.signal.aborted) return;
        const code = (error as Error & { code?: string }).code;
        setSearchState(
          code === 'FOCUS_NOT_FOUND' ? 'not-found'
            : 'error',
        );
        setSearchMatch(null);
      }
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    searchOpen,
    state,
    normalizedSearch,
    domainSearchInput,
    searchDomainLoading,
    resolvedSearchWallet,
    root,
    putCache,
    fetchPublicNetwork,
  ]);

  const focusCachedDomainSuggestion = useCallback(async (
    suggestion: CachedLeaderboardDomainSuggestion,
  ) => {
    suggestionRequestRef.current?.abort();
    const controller = new AbortController();
    suggestionRequestRef.current = controller;
    const serial = requestSerialRef.current;
    const current = () => !controller.signal.aborted && serial === requestSerialRef.current;
    setSearchState('loading');
    setSearchMatch(null);
    try {
      const payload = await fetchPublicNetwork(
        root,
        suggestion.wallet,
        controller.signal,
      );
      if (!current()) return;
      for (const focus of payload.breadcrumb.slice(1, -1)) {
        const key = keyWallet(focus);
        if (cacheRef.current.has(key)) continue;
        const parentPayload = await fetchPublicNetwork(
          root,
          key,
          controller.signal,
        );
        if (!current()) return;
        putCache(parentPayload);
      }
      if (!putCache(payload)) {setSearchState('error');return;}
      viewByFocusRef.current.set(keyWallet(activePath[activePath.length - 1] ?? root), view);
      returnViewByChildRef.current.set(keyWallet(payload.focusWallet), view);
      setActivePath(payload.breadcrumb.map(keyWallet));
      setSelected(null);
      setView(
        viewByFocusRef.current.get(keyWallet(payload.focusWallet)) ??
        publicCenteredView(stageSize, 1),
      );
      closeSearch();
      bloom(payload.focusWallet);
    } catch (error) {
      if (!current()) return;
      const code = (error as Error & { code?: string }).code;
      setSearchState(
        code === 'FOCUS_NOT_FOUND' ? 'not-found'
          : 'error',
      );
    } finally {
      if (suggestionRequestRef.current === controller) suggestionRequestRef.current = null;
    }
  }, [root, putCache, activePath, view, stageSize, closeSearch, bloom, fetchPublicNetwork]);


  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const sync = () => {
      const rect = stage.getBoundingClientRect();
      setStageSize((current) => {
        const width = Math.max(0, Math.round(rect.width));
        const height = Math.max(0, Math.round(rect.height));
        return current.width === width && current.height === height
          ? current
          : { width, height };
      });
    };
    sync();
    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(sync)
        : null;
    observer?.observe(stage);
    window.addEventListener('resize', sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [state]);

  useEffect(() => {
    if (stageSize.width <= 0 || stageSize.height <= 0) {
      setStageStable(false);
      return;
    }
    setStageStable(false);
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => setStageStable(true));
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [stageSize.width, stageSize.height]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const blockNativeGesture = (event: Event) => {
      if (event.cancelable) event.preventDefault();
    };
    stage.addEventListener('gesturestart', blockNativeGesture, { passive: false });
    stage.addEventListener('gesturechange', blockNativeGesture, { passive: false });
    stage.addEventListener('gestureend', blockNativeGesture, { passive: false });
    return () => {
      stage.removeEventListener('gesturestart', blockNativeGesture);
      stage.removeEventListener('gesturechange', blockNativeGesture);
      stage.removeEventListener('gestureend', blockNativeGesture);
    };
  }, [state]);

  const isMobile = stageSize.width < 640;
  const rootData = cacheRef.current.get(root) ?? null;

  const memberByWallet = useMemo(() => {
    const map = new Map<string, PublicChild>();
    cacheRef.current.forEach((data) => data.children.forEach((child) => map.set(keyWallet(child.wallet), child)));
    return map;
  }, [cacheVersion]);

  const focusWallet =
    activePath[activePath.length - 1] ??
    root;
  const focusData =
    cacheRef.current.get(focusWallet) ??
    rootData;
  const fallbackFocusKey =
    focusData
      ? keyWallet(focusData.focusWallet)
      : keyWallet(focusWallet);
  const {
    focusKey,
    workspace: publicWorkspace,
    inviteSlots: publicInviteSlots,
    layout,
  } = useMemo(
    () =>
      derivePublicOwnerLayoutView({
        focusData,
        workspaceOverride:
          workspaceOverrides[
            fallbackFocusKey
          ] ?? null,
        isMobile,
        activePathLength:
          activePath.length,
      }),
    [
      focusData,
      workspaceOverrides,
      fallbackFocusKey,
      isMobile,
      activePath.length,
    ],
  );

  usePublicNetworkSlotRetry({
    ready:
      state === 'ready' &&
      Boolean(focusData) && !refreshingBranch,
    focusKey:
      focusData
        ? keyWallet(
            focusData.focusWallet,
          )
        : '',
    slotAvailabilityKnown:
      focusData?.slotAvailabilityKnown,
    root,
    retryAttemptedRef:
      slotRetryAttemptedRef,
    retryControllerRef:
      slotRetryControllerRef,
    fetchFocus: fetchPublicNetwork,
    commit: putCache,
  });

  usePublicNetworkResumeRefresh({
    ready:
      state === 'ready' &&
      Boolean(focusData) && !refreshingBranch,
    root,
    focusKey:
      focusData
        ? keyWallet(
            focusData.focusWallet,
          )
        : '',
    blocked: Boolean(pending),
    fetchFocus: fetchPublicNetwork,
    commit: putCache,
  });

  const togglePublicGroup =
    useCallback((groupId: string) => {
      if (
        !focusData?.publishedLayout ||
        !focusKey
      ) {
        return;
      }

      setWorkspaceOverrides(
        (current) => {
          const source =
            current[focusKey] ??
            publicWorkspace;
          return {
            ...current,
            [focusKey]:
              toggleWorkspaceGroupCollapsed(
                source,
                groupId,
              ),
          };
        },
      );
    }, [
      focusData,
      focusKey,
      publicWorkspace,
    ]);

  const stopIntroForInteraction = useCallback(() => {
    introCancelledRef.current = true;
    if (introFitTimerRef.current !== null) {
      window.clearTimeout(introFitTimerRef.current);
      introFitTimerRef.current = null;
    }
    setCameraTransition(false);
  }, []);

  const nearestVisibleChild = useCallback((point: Point, radius = NODE_HIT_RADIUS) => {
    let nearest: (typeof layout.visuals)[number] | null = null;
    let nearestDistance = radius;
    for (const visual of layout.visuals) {
      if (visual.root) continue;
      const candidateDistance = Math.hypot(visual.x - point.x, visual.y - point.y);
      if (candidateDistance <= nearestDistance) {
        nearest = visual;
        nearestDistance = candidateDistance;
      }
    }
    return nearest;
  }, [layout.visuals]);

  const fitViewedRootInPlace = useCallback((animate = true) => {
    if (stageSize.width <= 0 || stageSize.height <= 0) return;
    const points = [
      ...layout.visuals.map((visual) => ({ x: visual.x, y: visual.y })),
      ...layout.groups.map((group) => ({ x: group.x, y: group.y })),
      ...publicInviteSlots,
    ];
    if (animate) setCameraTransition(true);
    setView(publicRootCenteredFittedView(stageSize, points));
    if (cameraTimerRef.current) window.clearTimeout(cameraTimerRef.current);
    cameraTimerRef.current = window.setTimeout(() => {
      setCameraTransition(false);
      cameraTimerRef.current = null;
    }, animate ? 760 : 0);
  }, [stageSize, layout.visuals, layout.groups, publicInviteSlots]);

  useEffect(() => {
    if (state !== 'ready' || !focusData || stageSize.width <= 0 || stageSize.height <= 0) return;
    if (!stageStable || introCancelledRef.current) return;
    if (keyWallet(focusData.focusWallet) !== root) return;

    // The mobile shell can settle through more than one measured size.
    // Re-center for each new stable viewport until the user interacts.
    // After interaction, ResizeObserver must never overwrite their camera.
    const introKey = `${root}:${stageSize.width}x${stageSize.height}`;
    if (introRootRef.current === introKey) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    setView(publicCenteredView(stageSize, 1));
    if (reducedMotion) {
      introRootRef.current = introKey;
      fitViewedRootInPlace(false);
      return;
    }
    introFitTimerRef.current = window.setTimeout(() => {
      introFitTimerRef.current = null;
      if (introCancelledRef.current) return;
      // Counted as shown only now: friends arriving meanwhile restart the wait.
      introRootRef.current = introKey;
      fitViewedRootInPlace(true);
    }, 140);
    return () => {
      if (introFitTimerRef.current !== null) {
        window.clearTimeout(introFitTimerRef.current);
        introFitTimerRef.current = null;
      }
    };
  }, [
    state,
    focusData?.focusWallet,
    root,
    stageSize.width,
    stageSize.height,
    stageStable,
    fitViewedRootInPlace,
  ]);

  const activate = useCallback(async (
    targetWallet: string,
    _parentDepth: number,
    direction: 'forward' | 'back' = 'forward',
  ) => {
    if (pending) return;
    const target = keyWallet(targetWallet);
    const current = keyWallet(focusWallet);
    if (target === current) return;

    viewByFocusRef.current.set(current, view);
    if (direction === 'forward') {
      returnViewByChildRef.current.set(target, view);
    }

    const serial = cancelNavigation();
    setSelected(null);
    const controller = new AbortController();
    branchRequestRef.current = controller;
    const cached = cacheRef.current.get(target);
    const background = !!cached && cacheRef.current.stale(target);
    if (!cached) setPending(target);
    if (background) setRefreshingBranch(true);

    try {
      let data = cached ?? null;
      if (!data) {
        data = await fetchPublicNetwork(root, target, controller.signal);
      }
      if (controller.signal.aborted || serial !== requestSerialRef.current || !data) return;
      if (!cached && !putCache(data)) return;
      setActivePath(data.breadcrumb.map(keyWallet));
      bloom(target);

      if (direction === 'back') {
        const immediateParent =
          focusData?.breadcrumb[focusData.breadcrumb.length - 2] ?? null;
        const exactParentView =
          immediateParent && keyWallet(immediateParent) === target
            ? returnViewByChildRef.current.get(current)
            : undefined;
        setView(
          exactParentView ??
          viewByFocusRef.current.get(target) ??
          publicCenteredView(stageSize, 1),
        );
      } else {
        setView(
          viewByFocusRef.current.get(target) ??
          publicCenteredView(stageSize, 1),
        );
      }
      if (background) {
        const refreshed = await fetchPublicNetwork(root, target, controller.signal);
        if (!controller.signal.aborted && serial === requestSerialRef.current) putCache(refreshed);
      }
    } catch (error) {
      if (controller.signal.aborted || serial !== requestSerialRef.current ||
        (error as Error).name === 'SupersededBranchRead') return;
      const code = (error as Error & { code?: string }).code;
      if (code === 'FOCUS_NOT_FOUND') {
        cacheRef.current.delete(target);
        setCacheVersion(value => value + 1);
        setActivePath([root]);
        setSelected(null);
      } else if (!background) {
        setBranchError(true);
      }
    } finally {
      if (branchRequestRef.current === controller) branchRequestRef.current = null;
      if (serial === requestSerialRef.current) setPending(null);
      if (serial === requestSerialRef.current) setRefreshingBranch(false);
    }
  }, [pending, focusWallet, focusData, view, cancelNavigation, root, putCache, bloom, stageSize, fetchPublicNetwork]);

  const showOverview = useCallback(() => {
    stopIntroForInteraction();
    closeSearch();
    if (pending) return;
    setSelected(null);
    if (keyWallet(focusWallet) !== root) {
      overviewAfterReturnRef.current = true;
      void activate(root, 0, 'back');
      return;
    }
    fitViewedRootInPlace(true);
  }, [stopIntroForInteraction, closeSearch, pending, focusWallet, root, activate, fitViewedRootInPlace]);

  useEffect(() => {
    if (!overviewAfterReturnRef.current || pending) return;
    overviewAfterReturnRef.current = false;
    if (keyWallet(focusWallet) === root) fitViewedRootInPlace(true);
  }, [pending, focusWallet, root, fitViewedRootInPlace]);

  const zoomAt = useCallback((screenPoint: Point, nextScale: number) => {
    setView((current) => {
      const scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
      const worldX = (screenPoint.x - current.x) / current.scale;
      const worldY = (screenPoint.y - current.y) / current.scale;
      return {
        x: screenPoint.x - worldX * scale,
        y: screenPoint.y - worldY * scale,
        scale,
      };
    });
  }, []);

  const zoomByKey = useCallback((direction: 1 | -1) => {
    stopIntroForInteraction();
    if (
      direction < 0 &&
      view.scale <= MIN_SCALE + 0.015 &&
      activePath.length > 1
    ) {
      void activate(
        activePath[activePath.length - 2],
        Math.max(0, activePath.length - 2),
        'back',
      );
      return;
    }
    if (stageSize.width <= 0 || stageSize.height <= 0) return;
    setCameraTransition(true);
    const factor = direction > 0 ? 1.16 : 0.86;
    zoomAt(
      { x: stageSize.width / 2, y: stageSize.height / 2 },
      view.scale * factor,
    );
    if (cameraTimerRef.current) window.clearTimeout(cameraTimerRef.current);
    cameraTimerRef.current = window.setTimeout(() => {
      setCameraTransition(false);
      cameraTimerRef.current = null;
    }, 220);
  }, [view.scale, activePath, activate, stageSize, zoomAt, stopIntroForInteraction]);

  const selectedMember = selected ? memberByWallet.get(selected) ?? null : null;
  const selectedData = selected ? cacheRef.current.get(selected) ?? null : null;
  const selectedNetwork = selectedData?.summary.network ?? selectedMember?.network ?? 0;
  const selectedDirect = selectedData?.summary.direct ?? selectedMember?.direct ?? 0;
  const breadcrumbStart = Math.max(0, activePath.length - 4);
  const shownBreadcrumb = activePath.slice(breadcrumbStart);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    stopIntroForInteraction();
    const target = event.target as HTMLElement | null;
    const interactive = Boolean(target?.closest('button,input,a,[data-no-pan="true"]'));
    const point = { x: event.clientX, y: event.clientY };
    pointersRef.current.set(event.pointerId, point);
    dragDistanceRef.current = 0;

    if (!interactive) {
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* best effort */ }
    }

    if (pointersRef.current.size === 1) {
      singlePointerRef.current = point;
      singlePointerAllowedRef.current = !interactive;
      pinchRef.current = null;
      pinchEnterIntentRef.current = null;
      pinchReturnIntentRef.current = false;
      return;
    }

    if (pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values());
      const center = midpoint(a, b);
      const startView = view;
      const rect = stageRef.current?.getBoundingClientRect();
      const worldAnchor = {
        x: (center.x - (rect?.left ?? 0) - startView.x) / startView.scale,
        y: (center.y - (rect?.top ?? 0) - startView.y) / startView.scale,
      };
      pinchRef.current = {
        startDistance: Math.max(1, pointDistance(a, b)),
        startCenter: center,
        startView,
        worldAnchor,
      };
      pinchCandidateWalletRef.current = nearestVisibleChild(worldAnchor)?.wallet ?? null;
      pinchEnterIntentRef.current = null;
      pinchReturnIntentRef.current = false;
      singlePointerRef.current = null;
      singlePointerAllowedRef.current = false;
      suppressClickRef.current = true;
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size === 1) {
      if (!singlePointerAllowedRef.current) return;
      const current = Array.from(pointersRef.current.values())[0];
      const previous = singlePointerRef.current;
      if (previous) {
        const dx = current.x - previous.x;
        const dy = current.y - previous.y;
        dragDistanceRef.current += Math.hypot(dx, dy);
        if (dragDistanceRef.current > 2) suppressClickRef.current = true;
        setView((value) => ({ ...value, x: value.x + dx, y: value.y + dy }));
      }
      singlePointerRef.current = current;
      return;
    }

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const [a, b] = Array.from(pointersRef.current.values());
      const center = midpoint(a, b);
      const nextDistance = pointDistance(a, b);
      const pinch = pinchRef.current;
      const rawScale = pinch.startView.scale * (nextDistance / pinch.startDistance);
      const nextScale = clamp(rawScale, MIN_SCALE, MAX_SCALE);
      const localCenter = { x: center.x - rect.left, y: center.y - rect.top };
      setView({
        x: localCenter.x - pinch.worldAnchor.x * nextScale,
        y: localCenter.y - pinch.worldAnchor.y * nextScale,
        scale: nextScale,
      });

      if (
        pinchCandidateWalletRef.current &&
        rawScale >= Math.max(NODE_ENTER_SCALE, pinch.startView.scale * 1.18)
      ) {
        pinchEnterIntentRef.current = pinchCandidateWalletRef.current;
      }
      if (rawScale < MIN_SCALE * 0.88 && activePath.length > 1) {
        pinchReturnIntentRef.current = true;
      }
      suppressClickRef.current = true;
    }
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);

    if (pointersRef.current.size === 1) {
      singlePointerRef.current = Array.from(pointersRef.current.values())[0];
      singlePointerAllowedRef.current = false;
      return;
    }

    if (pointersRef.current.size === 0) {
      const enterWallet = pinchEnterIntentRef.current;
      const returnIntent = pinchReturnIntentRef.current;
      singlePointerRef.current = null;
      singlePointerAllowedRef.current = false;
      pinchRef.current = null;
      pinchCandidateWalletRef.current = null;
      pinchEnterIntentRef.current = null;
      pinchReturnIntentRef.current = false;

      if (enterWallet) {
        void activate(enterWallet, Math.max(0, activePath.length - 1), 'forward');
      } else if (returnIntent && activePath.length > 1) {
        void activate(
          activePath[activePath.length - 2],
          Math.max(0, activePath.length - 2),
          'back',
        );
      }

      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
  };

  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    stopIntroForInteraction();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (
      event.deltaY > 0 &&
      view.scale <= MIN_SCALE + 0.01 &&
      activePath.length > 1
    ) {
      wheelReturnDistanceRef.current += Math.abs(event.deltaY);
      if (wheelReturnDistanceRef.current >= 160) {
        wheelReturnDistanceRef.current = 0;
        void activate(
          activePath[activePath.length - 2],
          Math.max(0, activePath.length - 2),
          'back',
        );
      }
      return;
    }

    if (event.deltaY <= 0 || view.scale > MIN_SCALE + 0.01) {
      wheelReturnDistanceRef.current = 0;
    }

    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const factor = event.deltaY < 0 ? 1.09 : 0.91;
    const nextScale = view.scale * factor;

    if (event.deltaY < 0) {
      const worldPoint = {
        x: (point.x - view.x) / view.scale,
        y: (point.y - view.y) / view.scale,
      };
      const candidate = nearestVisibleChild(worldPoint);
      if (candidate && nextScale >= NODE_ENTER_SCALE) {
        const candidateKey = keyWallet(candidate.wallet);
        if (wheelEnterWalletRef.current === candidateKey) {
          wheelEnterDistanceRef.current += Math.abs(event.deltaY);
        } else {
          wheelEnterWalletRef.current = candidateKey;
          wheelEnterDistanceRef.current = Math.abs(event.deltaY);
        }
        if (wheelEnterDistanceRef.current >= WHEEL_ENTER_DISTANCE) {
          wheelEnterDistanceRef.current = 0;
          wheelEnterWalletRef.current = null;
          void activate(candidate.wallet, Math.max(0, activePath.length - 1), 'forward');
          return;
        }
      } else {
        wheelEnterDistanceRef.current = 0;
        wheelEnterWalletRef.current = null;
      }
    } else {
      wheelEnterDistanceRef.current = 0;
      wheelEnterWalletRef.current = null;
    }

    zoomAt(point, nextScale);
  };

  if (state === 'loading') {
    return (
      <section className="publicLoadingCanvas networkCard" aria-busy="true">
        <div className="publicLoadingUtility" data-no-pan="true">
          <span className="loadingNetworkBadge" title={rootWallet}>
            <NetworkWalletLabel address={root} />
          </span>
        </div>
        <div className="publicLoadingStage">
          <div className="inlineNetworkLoading" role="status" aria-label={e.visibleNetwork}>
            <i /><i /><i />
          </div>
        </div>
        <style jsx>{`
          .publicLoadingCanvas{width:min(100%,520px);height:100%;min-height:0;margin:0 auto;padding:0;box-sizing:border-box;display:flex;flex-direction:column;border:1px solid var(--gx-line)!important;border-radius:18px;background:var(--gx-bg) !important;overflow:hidden}
          .publicLoadingUtility{min-height:40px;padding:4px 6px;box-sizing:border-box;display:flex;align-items:center;border-bottom:1px solid var(--gx-line);background:var(--gx-bg)}
          .loadingNetworkBadge{min-width:0;max-width:124px;height:20px;padding:0 6px;box-sizing:border-box;display:flex;align-items:center;border:1px solid var(--gx-line);border-radius:7px;background:transparent;color:var(--gx-gold-text);font-size:.44rem;font-weight:800;overflow:hidden;white-space:nowrap}
          .loadingNetworkBadge :global(*){min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
          .publicLoadingStage{position:relative;flex:1 1 auto;min-height:0;display:grid;place-items:center;background:var(--gx-bg)}
          .inlineNetworkLoading{display:flex;align-items:center;justify-content:center;gap:5px;opacity:.66}
          .inlineNetworkLoading i{width:5px;height:5px;border-radius:50%;background:var(--gx-gold-edge);animation:publicLoadingDot 850ms ease-in-out infinite}
          .inlineNetworkLoading i:nth-child(2){animation-delay:120ms}
          .inlineNetworkLoading i:nth-child(3){animation-delay:240ms}
          @keyframes publicLoadingDot{0%,100%{opacity:.25}50%{opacity:1}}
          @media(prefers-reduced-motion:reduce){.inlineNetworkLoading i{animation:none;opacity:.65}}
        `}</style>
      </section>
    );
  }

  if (state === 'error' || !rootData) {
    const maintenance = errorCode === 'PUBLIC_NETWORK_DISABLED';
    return <section className="publicState networkCard"><div className="stateGlyph"><NetworkGlyph size={34} /></div><h1>{maintenance ? h.maintenanceTitle : e.exploreTitle}</h1><p>{maintenance ? h.maintenanceDescription : e.maintenance}</p><div className="stateActions"><button type="button" onClick={onBack}>{backLabel}</button>{maintenance ? null : <button type="button" onClick={() => void loadRoot()}>{t.retry}</button>}</div><PublicStateStyles /><style jsx>{`.stateActions{width:min(100%,320px);margin:18px auto 0;display:grid;grid-template-columns:1fr 1fr;gap:8px}.stateActions button{min-height:43px;border:1px solid var(--gx-line);border-radius:12px;background:transparent;color:var(--gx-gold-text);font:inherit;font-size:.66rem;font-weight:900;cursor:pointer}.stateActions button:only-child{grid-column:1/-1}`}</style></section>;
  }

  const elasticScope = `${keyWallet(focusWallet)}>`;
  // People in an opened group hang on the group, everybody else on the centre.
  const elasticGroup = new Map(layout.edges.map((edge) => edge.key.split('->'))
    .filter(([from]) => from.startsWith('group:')).map(([from, to]) => [to, from]));

  return (
    <section className="publicCanvasPage networkCard">
      <button type="button" className="otherNetworkBadge" data-no-pan="true" data-network-interactive="true" onClick={onBack}>
        <span aria-hidden="true">{profileDirection === 'rtl' ? '›' : '‹'}</span><span>{backLabel}</span>
      </button>
      <div className="networkUtilityRow" data-no-pan="true">
        <div className="networkIdentity">
          <button
            type="button"
            className={`searchToggle${searchOpen ? ' active' : ''}`}
            onClick={() => {
              if (searchOpen) {
                closeSearch();
              } else {
                setSearchOpen(true);
              }
            }}
            aria-label={searchOpen ? c.close : e.walletPlaceholder}
            title={searchOpen ? c.close : e.walletPlaceholder}
            aria-expanded={searchOpen}
          >
            <SearchGlyph />
          </button>
        </div>
        <div className="publicControls topControls" data-network-interactive="true">
          <button type="button" aria-label={c.centerNetwork} title={c.centerNetwork} onClick={showOverview}><OverviewGlyph /></button>
        </div>
      </div>
      {searchOpen ? (
        <div className="publicSearchBar" data-no-pan="true" data-network-interactive="true">
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={`${e.walletPlaceholder} · .vet`}
            aria-label={e.walletPlaceholder}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
          />
          {normalizedSearch.length >= 3 ? (
            <div className="publicSearchResult" dir={profileDirection}>
              {searchState === 'loading' ? (
                <span>…</span>
              ) : searchState === 'found' && searchMatch ? (
                <button
                  type="button"
                  onClick={() => {
                    closeSearch();
                    void activate(searchMatch.wallet, Math.max(0, activePath.length - 1), 'forward');
                  }}
                >
                  <NetworkWalletLabel address={searchMatch.wallet} />
                  <i aria-hidden="true">›</i>
                </button>
              ) : searchState === 'error' ? (
                <span>{e.maintenance}</span>
              ) : cachedDomainSuggestions.length ? (
                cachedDomainSuggestions.map((suggestion) => (
                  <button
                    type="button"
                    className="domainSuggestion"
                    key={suggestion.wallet}
                    onClick={() => void focusCachedDomainSuggestion(suggestion)}
                  >
                    <span className="domainSuggestionIdentity">
                      <strong dir="auto">{formatVechainDomainLabel(suggestion.domain)}</strong>
                      <small dir="ltr">{shortWallet(suggestion.wallet)}</small>
                    </span>
                    <i aria-hidden="true">›</i>
                  </button>
                ))
              ) : (
                <span>{t.noMatching}</span>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
      <div ref={stageRef} role="group" aria-label={`${t.networkSize}: ${rootData.summary.network.toLocaleString()}`} className="publicStage" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onWheel={onWheel} onKeyDown={(event) => { if (event.ctrlKey || event.metaKey || event.altKey) return; if (event.key === '+' || event.key === '=') zoomByKey(1); else if (event.key === '-') zoomByKey(-1); else if (event.key === '0') showOverview(); }} onClick={(event) => { if (suppressClickRef.current) return; if ((event.target as HTMLElement).closest('[data-network-interactive="true"]')) return; if (dragDistanceRef.current > 6) return; setSelected(null); if (searchOpen) closeSearch(); }}>
        <div className="publicAmbient" aria-hidden="true" />
        <nav className={`breadcrumbs${activePath.length === 1 ? ' rootOnly' : ''}`} aria-label={t.directNetwork} data-no-pan="true" data-network-interactive="true">
          {breadcrumbStart > 0 ? <span className="crumbEllipsis">…</span> : null}
          {shownBreadcrumb.map((item, index) => {
            const absoluteIndex = breadcrumbStart + index;
            const isCurrent = absoluteIndex === activePath.length - 1;
            return (
              <span className="crumbWrap" key={keyWallet(item)}>
                {index > 0 || breadcrumbStart > 0 ? <span className="crumbSep">{profileDirection === 'rtl' ? '‹' : '›'}</span> : null}
                <button
                  type="button"
                  className={isCurrent ? 'crumb current' : 'crumb'}
                  disabled={isCurrent || Boolean(pending)}
                  onClick={() => { if (!isCurrent) void activate(item, Math.max(0, absoluteIndex - 1), 'back'); }}
                >
                  <NetworkWalletLabel address={item} />
                </button>
              </span>
            );
          })}
        </nav>
        <div className={`publicWorld${cameraTransition ? ' cameraTransition' : ''}`} style={{ ...(layout.visuals.length <= 13 ? { '--network-label-size': `${clamp(10.5 / view.scale, 8, 18)}px` } : {}), width: PLANE_W, height: PLANE_H, transform: `translate3d(${view.x}px,${view.y}px,0) scale(${view.scale})`, transformOrigin: '0 0' }}>
          <svg className="publicEdges" width={PLANE_W} height={PLANE_H} viewBox={`0 0 ${PLANE_W} ${PLANE_H}`} aria-hidden="true">
            {layout.edges.map((edge) => (
              <path
                key={edge.key}
                className={edge.active || memberByWallet.get(edge.key.split('->')[1])?.live || (selected ? edge.key.endsWith('->' + selected) : false) ? 'active' : ''}
                d={publicEdgePath(edge.x1, edge.y1, edge.x2, edge.y2)}
                data-elastic-line={elasticScope + edge.key.split('->')[1]}
              />
            ))}
            <PublicNetworkInviteSlotEdges
              slots={publicInviteSlots}
              centerX={CENTER_X}
              rootY={ROOT_Y}
              edgePath={publicEdgePath}
              elasticScope={elasticScope}
            />
          </svg>
          {layout.visuals.map((visual) => {
            const member = visual.member;
            const data = cacheRef.current.get(visual.wallet);
            const branchCount = visual.root
              ? (focusData?.summary.network ?? rootData.summary.network)
              : (data?.summary.network ?? member?.network ?? 0);
            const isViewedRoot = visual.root && keyWallet(focusWallet) === root;
            const isActive = activePath.includes(visual.wallet);
            const isSelected = selected === visual.wallet;
            return <button key={visual.wallet} type="button" className={`publicNode ${visual.root ? 'root' : ''} ${isViewedRoot ? 'rootIdentityOnly' : ''} ${isActive ? 'active' : ''} ${isSelected ? 'selected' : ''} ${bloomWallet === visual.wallet ? 'bloom' : ''}`} data-label-above={!visual.root && visual.y < ROOT_Y && Math.abs(visual.x - CENTER_X) < 90 ? '' : undefined} style={{ left: visual.x, top: visual.y } as CSSProperties} data-elastic={visual.root ? elasticScope : elasticScope + visual.wallet} data-elastic-parent={visual.root ? undefined : elasticScope + (elasticGroup.get(visual.wallet) ?? '')} data-network-interactive="true" onContextMenu={(event) => event.preventDefault()} onDragStart={(event) => event.preventDefault()} onClick={(event) => { event.stopPropagation(); if (dragDistanceRef.current > 6) return; setSelected(visual.wallet); }} data-live={visual.root ? undefined : member?.live}>{visual.root ? null : <NetworkTeam direct={member?.direct ?? 0} live={member?.friendsLive} out={{ x: visual.x - CENTER_X, y: visual.y - ROOT_Y }} />}<span className="publicAvatar"><NetworkWalletIdentity address={visual.wallet} root={visual.root} showLabel={false} size={visual.root ? 56 : 40} /></span><strong><NetworkWalletLabel address={visual.wallet} /></strong>{visual.root && !isViewedRoot ? <small className="nodeNetworkMetric"><NetworkCountGlyph /><span>{branchCount.toLocaleString()}</span></small> : null}</button>;
          })}
          <ElasticNetwork ready still={false} scale={view.scale} />
          <PublicNetworkOwnerGroups
            groups={layout.groups}
            groupFallback={w.group}
            elasticScope={elasticScope}
            peopleCount={u.peopleCount}
            shouldIgnoreClick={() =>
              dragDistanceRef.current > 6
            }
            onToggle={(groupId) => {
              setSelected(null);
              togglePublicGroup(groupId);
            }}
          />
          <PublicNetworkInviteSlotNodes
            slots={publicInviteSlots}
            elasticScope={elasticScope}
            labels={{
              available: u.available,
              pending: t.pendingAcceptance,
              inProgress: t.inProgress,
            }}
          />
          {pending ? <div className="pendingBranch" style={{ left: layout.positions.get(pending)?.x ?? CENTER_X, top: (layout.positions.get(pending)?.y ?? ROOT_Y) + 48 } as CSSProperties}><i /><i /><i /></div> : null}
        </div>
        {branchError ? <div className="branchError" data-no-pan="true"><span>{e.maintenance}</span><button type="button" onClick={() => setBranchError(false)} aria-label={c.close}>×</button></div> : null}
        {activePath.length > 1 ? <button type="button" className="parentReturn" data-no-pan="true" data-network-interactive="true" onClick={() => void activate(activePath[activePath.length - 2], Math.max(0, activePath.length - 2), 'back')} disabled={Boolean(pending)}>{profileDirection === 'rtl' ? '›' : '‹'} {t.invitedBy}</button> : null}
        {selected ? (
          <NetworkFriendCard
            address={selected}
            live={selected === focusWallet || selectedMember?.live === true}
            raised={activePath.length > 1}
            dir={profileDirection}
            closeLabel={c.close}
            stats={[
              { label: t.networkSize, value: selectedNetwork },
              { label: t.direct, value: selectedDirect },
            ]}
            action={selected !== focusWallet && selectedMember && selectedMember.direct > 0 ? {
              label: c.expandBranch,
              disabled: Boolean(pending),
              onClick: () => void activate(selectedMember.wallet, Math.max(0, activePath.length - 1), 'forward'),
            } : undefined}
            onClose={() => setSelected(null)}
            onCovered={(pixels) => {
              setCameraTransition(true);
              setView((current) => ({ ...current, y: current.y - pixels }));
              if (cameraTimerRef.current) window.clearTimeout(cameraTimerRef.current);
              cameraTimerRef.current = window.setTimeout(() => setCameraTransition(false), 420);
            }}
          />
        ) : null}
      </div>
      <style jsx>{`
        .publicCanvasPage{width:min(100%,520px);height:100%;min-height:0;margin:0 auto;padding:0;box-sizing:border-box;position:relative;display:flex;flex-direction:column;border:1px solid var(--gx-line)!important;border-radius:18px;background:var(--gx-bg) !important;overflow:hidden}
        .networkUtilityRow{display:flex;align-items:center}
        .networkIdentity{display:flex}
        .otherNetworkBadge{min-width:0;max-width:112px;height:20px;padding:0 6px;box-sizing:border-box;display:flex;align-items:center;border:1px solid var(--gx-line);border-radius:7px;background:transparent;color:var(--gx-gold-text);font-size:.44rem;font-weight:800;overflow:hidden;white-space:nowrap}.otherNetworkBadge :global(*){min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .searchToggle{flex:0 0 auto;width:28px;height:29px;padding:0;display:grid;place-items:center;border:1px solid var(--gx-line);border-radius:8px;background:var(--gx-bg);color:var(--gx-sub);font:inherit;cursor:pointer}.searchToggle:hover,.searchToggle.active{border-color:var(--gx-line);color:var(--gx-gold-text);background:transparent}
        .publicControls.topControls{position:static;z-index:auto;right:auto;bottom:auto;display:flex;align-items:center;gap:3px;flex:0 0 auto}.publicControls.topControls button{display:grid;place-items:center;width:36px;height:36px;padding:0;border:1px solid var(--gx-line);border-radius:8px;background:var(--gx-bg);color:var(--gx-sub);font:inherit;font-size:.68rem;font-weight:850;cursor:pointer}.publicControls.topControls button:hover{border-color:var(--gx-line);color:var(--gx-gold-text)}.publicSearchBar{position:absolute;z-index:85;top:44px;inset-inline:6px;margin:0;padding:5px;box-sizing:border-box;border:1px solid var(--gx-line);border-radius:12px;background:var(--gx-bg);box-shadow:none;backdrop-filter:blur(10px)}.publicSearchBar>input{width:100%;height:34px;box-sizing:border-box;padding:0 10px;border:1px solid var(--gx-line);border-radius:10px;background:var(--gx-bg);color:var(--gx-ink);font:inherit;font-size:16px;outline:none;user-select:text;-webkit-user-select:text;-webkit-touch-callout:default}.publicSearchBar>input:focus{border-color:var(--gx-gold-edge)}.publicSearchResult{position:absolute;z-index:50;top:38px;inset-inline-start:0;width:100%;box-sizing:border-box;padding:5px;border:1px solid var(--gx-line);border-radius:11px;background:var(--gx-bg);box-shadow:none}.publicSearchResult>span{display:block;padding:8px;color:var(--gx-dim);font-size:.56rem;text-align:center}.publicSearchResult>button{width:100%;min-height:38px;padding:0 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;border:0;border-radius:8px;background:transparent;color:var(--gx-ink);font:inherit;font-size:.62rem;font-weight:850;cursor:pointer}.domainSuggestionIdentity{min-width:0;display:grid;gap:1px;text-align:start}.domainSuggestionIdentity strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.domainSuggestionIdentity small{color:var(--gx-dim);font-size:.5rem;font-weight:700}.publicSearchResult>button:hover{background:transparent}.publicSearchResult i{font-style:normal;color:var(--gx-gold-text)}.publicStage{position:relative;flex:1 1 auto;min-height:0;height:auto;overflow:hidden;touch-action:none;overscroll-behavior:contain;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:grab}.publicStage:active{cursor:grabbing}.publicAmbient{position:absolute;left:50%;top:0;width:min(820px,92vw);height:410px;transform:translateX(-50%);background:transparent;pointer-events:none}.publicWorld{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform}.publicWorld.cameraTransition{transition:transform 760ms cubic-bezier(.18,.82,.2,1)}.publicEdges{position:absolute;inset:0;pointer-events:none;overflow:visible}.publicEdges path{fill:none;vector-effect:non-scaling-stroke;stroke:var(--gx-line);stroke-width:1.6;stroke-linecap:round}.publicEdges path.active{stroke:var(--gx-gold-edge);stroke-width:2}.publicNode{position:absolute;transform:translate(-50%,-50%);font:inherit;cursor:pointer;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:none}.publicNode{z-index:5;width:52px;height:52px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--gx-sub);display:block}.publicNode.root{width:74px;height:74px;z-index:8;background:var(--gx-bg)}.publicNode strong{position:absolute;left:50%;top:calc(100% + 6px);width:92px;transform:translateX(-50%);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--gx-dim);font-size:.46rem;font-weight:800}.publicNode small{position:absolute;left:50%;top:calc(100% + 20px);transform:translateX(-50%);color:var(--gx-gold-text);font-size:.48rem;font-weight:900;white-space:nowrap}.nodeNetworkMetric{display:inline-flex!important;align-items:center;justify-content:center;gap:3px}.publicNode.root strong{top:calc(100% + 7px);width:110px;color:var(--gx-dim);font-size:.48rem}.publicNode.root.rootIdentityOnly strong{top:calc(100% + 8px)}.publicNode.root small{top:calc(100% + 22px);color:var(--gx-gold-text);font-size:.52rem}.publicNode.active strong,.publicNode.selected strong{color:var(--gx-gold-text)}.publicNode.selected .publicAvatar{box-shadow:none}.publicNode.root .publicAvatar{inset:7px;width:auto;height:auto;border-color:transparent;color:var(--gx-gold-text);background:var(--gx-bg);position:absolute}.publicNode.root .publicAvatar::after{content:'';position:absolute;inset:-8px;border:3px solid var(--gx-gold-edge);border-radius:50%;box-shadow:none;pointer-events:none}.publicAvatar{position:absolute;inset:0;width:52px;height:52px;display:grid;place-items:center;border:1.5px solid var(--gx-line);border-radius:50%;box-sizing:border-box;background:var(--gx-bg);color:var(--gx-dim);box-shadow:none}.publicAvatar :global(.identity){width:100%;height:100%;display:grid;place-items:center}.publicAvatar :global(.avatarSlot){position:relative;display:grid;place-items:center}.publicAvatar :global(.avatarSlot img){position:absolute;inset:0;margin:auto;border-radius:50%;object-fit:cover;transition:opacity 160ms ease}.publicNode.root.bloom:not(.selected) .publicAvatar{animation:publicNodeBloom 620ms cubic-bezier(.16,.82,.2,1) both}.breadcrumbs{position:absolute;z-index:60;inset-inline-start:8px;top:8px;max-width:calc(100% - 16px);padding:3px 5px;display:flex;align-items:center;overflow:hidden;white-space:nowrap;border:1px solid var(--gx-line);border-radius:8px;background:var(--gx-bg);backdrop-filter:blur(5px)}.breadcrumbs.rootOnly{display:none}.crumbWrap{display:flex;align-items:center;min-width:0}.crumbSep,.crumbEllipsis{flex:0 0 auto;color:var(--gx-dim);font-size:.62rem;margin:0 1px}.crumb{max-width:60px;padding:2px 4px;border:0;background:transparent;color:var(--gx-dim);font:inherit;font-size:.5rem;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}.crumb.current{color:var(--gx-gold-text);cursor:default}.crumb:disabled{opacity:.8}.parentReturn{position:absolute;z-index:55;inset-inline-start:8px;bottom:8px;min-height:34px;padding:0 11px;border:1px solid var(--gx-line);border-radius:10px;background:var(--gx-bg);color:var(--gx-dim);font:inherit;font-size:.55rem;font-weight:850;cursor:pointer}.parentReturn:disabled{opacity:.4}.pendingBranch{position:absolute;z-index:20;transform:translate(-50%,-50%);display:flex;gap:4px}.pendingBranch i{width:4px;height:4px;border-radius:50%;background:var(--gx-gold-edge);animation:publicDot 800ms ease-in-out infinite}.pendingBranch i:nth-child(2){animation-delay:110ms}.pendingBranch i:nth-child(3){animation-delay:220ms}.branchError{position:absolute;z-index:45;left:50%;bottom:14px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:7px 9px 7px 11px;border:1px solid var(--gx-line);border-radius:10px;background:var(--gx-bg);color:var(--gx-bad);font-size:.52rem}.branchError button{width:24px;height:24px;border:0;background:transparent;color:var(--gx-dim);cursor:pointer}.publicCanvasPage button:focus-visible,.publicExplorePage button:focus-visible{outline:2px solid var(--gx-gold-edge);outline-offset:2px}@keyframes publicNodeBloom{0%{box-shadow:0 0 0 0 var(--gx-gold-edge)}55%{box-shadow:0 0 0 3px var(--gx-gold-edge)}100%{box-shadow:0 0 0 0 var(--gx-gold-edge)}}@keyframes publicDot{0%,100%{opacity:.25}50%{opacity:1}}@media(max-width:700px){.branchError{bottom:61px}}@media(prefers-reduced-motion:reduce){.publicNode.root.bloom:not(.selected) .publicAvatar,.pendingBranch i{animation:none}.publicWorld{will-change:auto}.publicWorld.cameraTransition{transition:none}}
      `}</style>
    </section>
  );
}
