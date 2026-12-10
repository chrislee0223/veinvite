'use client';

import {
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';

import {
  getLocaleDirection,
  isLocale,
  type SupportedLocale,
} from '@/lib/i18n/locales';
import { REWARD_FORECAST_COPY } from '@/lib/i18n/rewardForecastCopy';
import { PUBLIC_ACTIVE_FORECAST_MODEL_VERSION, type PublicRewardEstimateScope } from '@/lib/rewards/activeSharedPoolForecast';
import type { FirstPaintPublicRewardForecast } from '@/lib/rewards/publicRewardForecastFirstPaint';
import {
  forecastSnapshotAgeMs,
  isRestorableRewardForecast,
  isRewardForecastStale,
  needsImmediateLiveForecastRefresh,
} from '@/lib/rewards/rewardForecastCacheGuards';

type ElasticEstimatePreview =
  | { mode: 'PENDING' | 'LEGACY' }
  | {
      mode: 'ELASTIC_SCENARIOS';
      oneWinnerWei: string;
      twoWinnersWei: string;
      threeWinnersWei: string;
      displayEstimateWei: string;
      projectedRecipients: number;
      acceptedParticipants: number;
      rewardCohortRoundId: number;
      estimateScope: PublicRewardEstimateScope;
    };

function readElasticEstimate(value: unknown): ElasticEstimatePreview | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const r = value as Record<string, unknown>;
  if (r.mode === 'PENDING' || r.mode === 'LEGACY') return { mode: r.mode };
  if (r.mode !== 'ELASTIC_SCENARIOS' ||
      !Number.isSafeInteger(r.acceptedParticipants) ||
      !Number.isSafeInteger(r.rewardCohortRoundId) ||
      !Number.isSafeInteger(r.projectedRecipients) ||
      Number(r.projectedRecipients) < 1 ||
      (r.estimateScope !== 'UNCOMMITTED_CAPACITY' && r.estimateScope !== 'PROTECTED_CURRENT_WINDOW') ||
      (r.estimateScope === 'PROTECTED_CURRENT_WINDOW' && r.displayEstimateWei === '0') ||
      ![r.oneWinnerWei,r.twoWinnersWei,r.threeWinnersWei,r.displayEstimateWei]
        .every((w) => typeof w === 'string' && /^[0-9]+$/.test(w))) {
    return { mode: 'PENDING' };
  }
  return {
    mode: 'ELASTIC_SCENARIOS',
    oneWinnerWei: String(r.oneWinnerWei),
    twoWinnersWei: String(r.twoWinnersWei),
    threeWinnersWei: String(r.threeWinnersWei),
    displayEstimateWei: String(r.displayEstimateWei),
    projectedRecipients: Number(r.projectedRecipients),
    acceptedParticipants: Number(r.acceptedParticipants),
    rewardCohortRoundId: Number(r.rewardCohortRoundId),
    estimateScope: r.estimateScope,
  };
}

type RewardForecastResponse =
  | {
      generatedAt?: string;
      modelVersion?: string | null;
      status: 'pending';
      estimatedRewardWei: null;
      stale?: boolean;
    }
  | {
      generatedAt?: string;
      modelVersion?: string | null;
      status: 'ready';
      estimatedRewardWei: string;
      elasticEstimate?: ElasticEstimatePreview;
      stale?: boolean;
    };

type PersistedRewardForecast = {
  savedAt: number;
  forecast: RewardForecastResponse;
};

type IdleWindow = Window & {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number },
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
};

const PREVIEW_FORECAST: RewardForecastResponse = {
  generatedAt: '2026-01-01T00:00:00.000Z',
  modelVersion: 'preview',
  status: 'ready',
  estimatedRewardWei: '147740500000000000000',
  elasticEstimate: {
    mode: 'ELASTIC_SCENARIOS',
    oneWinnerWei: '147740500000000000000',
    twoWinnersWei: '73870250000000000000',
    threeWinnersWei: '49246833333333333333',
    displayEstimateWei: '147740500000000000000',
    projectedRecipients: 1,
    acceptedParticipants: 1,
    rewardCohortRoundId: 124,
    estimateScope: 'UNCOMMITTED_CAPACITY',
  },
  stale: false,
};

const CLIENT_FORECAST_CACHE_MS = 15 * 60_000;
// Participation polling shares the public CDN. The server alone owns
// the 15-minute funding refresh, independent of the number of viewers.
const PARTICIPATION_REFRESH_MS = 3 * 60_000;
const BACKGROUND_PUBLIC_REFRESH_DELAY_MS = 600;
// A new forecast model always uses a new browser cache namespace.
const PERSISTED_FORECAST_STORAGE_KEY =
  `veinvite_reward_forecast_${PUBLIC_ACTIVE_FORECAST_MODEL_VERSION}_recent_v5`;
const APP_READY_EVENT = 'veinvite-app-ready';
const APP_READY_IDLE_FALLBACK_MS = 900;
const REWARD_FORECAST_UPDATED_EVENT = 'veinvite-reward-forecast-updated';
const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect;

let cachedForecast: RewardForecastResponse | null = null;
let cachedForecastAt = 0;
let inFlightForecast: Promise<RewardForecastResponse> | null = null;
let inFlightFirstVisibleForecast: Promise<RewardForecastResponse | null> | null = null;

function formatRewardWei(value: string): string {
  if (!/^\d+$/.test(value)) return '0.00';

  const wei = BigInt(value);
  const hundredthWei = 10n ** 16n;
  const roundedHundredths =
    (wei + hundredthWei / 2n) / hundredthWei;
  const whole = (roundedHundredths / 100n).toString();
  const fraction = (roundedHundredths % 100n)
    .toString()
    .padStart(2, '0');
  const groupedWhole = whole.replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ',',
  );

  return `${groupedWhole}.${fraction}`;
}

function normalizeForecastResponse(
  value: unknown,
): RewardForecastResponse | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const generatedAt =
    typeof record.generatedAt === 'string' &&
    !Number.isNaN(Date.parse(record.generatedAt))
      ? record.generatedAt
      : undefined;
  const modelVersion =
    typeof record.modelVersion === 'string'
      ? record.modelVersion
      : record.modelVersion === null
        ? null
        : undefined;
  const stale = record.stale === true;

  if (
    record.status === 'ready' &&
    typeof record.estimatedRewardWei === 'string' &&
    /^\d+$/.test(record.estimatedRewardWei) &&
    readElasticEstimate(record.elasticEstimate)?.mode === 'ELASTIC_SCENARIOS' &&
    (record.elasticEstimate as { displayEstimateWei: string }).displayEstimateWei === record.estimatedRewardWei &&
    modelVersion === PUBLIC_ACTIVE_FORECAST_MODEL_VERSION &&
    forecastSnapshotAgeMs(generatedAt, Date.now()) !== null
  ) {
    return {
      generatedAt,
      modelVersion,
      status: 'ready',
      estimatedRewardWei: record.estimatedRewardWei,
      elasticEstimate: readElasticEstimate(record.elasticEstimate),
      stale: isRewardForecastStale({ generatedAt, nowMs: Date.now(), stale }),
    };
  }

  if (
    record.status === 'pending' &&
    record.estimatedRewardWei === null
  ) {
    return {
      generatedAt,
      modelVersion,
      status: 'pending',
      estimatedRewardWei: null,
      stale,
    };
  }

  return null;
}

function forecastGeneratedAtMs(
  forecast: RewardForecastResponse,
): number {
  if (!forecast.generatedAt) return 0;
  const generatedAtMs = Date.parse(forecast.generatedAt);
  return Number.isNaN(generatedAtMs) ? 0 : generatedAtMs;
}

function pickPreferredForecast(
  ...candidates: Array<RewardForecastResponse | null | undefined>
): RewardForecastResponse | null {
  let preferred: RewardForecastResponse | null = null;

  for (const candidate of candidates) {
    if (!candidate) continue;
    // A long-lived tab can keep module memory beyond the 24-hour limit.
    // Never prefer an expired ready snapshot over a valid pending/new result.
    if (
      candidate.status === 'ready' &&
      (candidate.modelVersion !== PUBLIC_ACTIVE_FORECAST_MODEL_VERSION ||
        forecastSnapshotAgeMs(candidate.generatedAt, Date.now()) === null)
    ) continue;
    if (!preferred) {
      preferred = candidate;
      continue;
    }

    const candidateReady = candidate.status === 'ready';
    const preferredReady = preferred.status === 'ready';
    if (candidateReady && !preferredReady) {
      preferred = candidate;
      continue;
    }
    if (!candidateReady && preferredReady) {
      continue;
    }

    if (
      // A live API result may contain newer elastic scenarios even when the
      // underlying hourly allocation snapshot has the same timestamp.
      forecastGeneratedAtMs(candidate) >=
      forecastGeneratedAtMs(preferred)
    ) {
      preferred = candidate;
    }
  }

  return preferred;
}

function readPersistedForecast(): RewardForecastResponse | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.localStorage.getItem(
      PERSISTED_FORECAST_STORAGE_KEY,
    );
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<PersistedRewardForecast>;
    const savedAt = parsed.savedAt;
    const forecast = normalizeForecastResponse(parsed.forecast);
    const nowMs = Date.now();

    if (
      !forecast ||
      !isRestorableRewardForecast({
        savedAt,
        generatedAt: forecast.generatedAt,
        modelVersion: forecast.modelVersion,
        status: forecast.status,
        expectedModelVersion: PUBLIC_ACTIVE_FORECAST_MODEL_VERSION,
        nowMs,
      })
    ) {
      window.localStorage.removeItem(
        PERSISTED_FORECAST_STORAGE_KEY,
      );
      return null;
    }

    return {
      ...forecast,
      stale: isRewardForecastStale({
        generatedAt: forecast.generatedAt,
        nowMs,
        stale: forecast.stale,
        savedAt: savedAt as number,
      }),
    };
  } catch {
    return null;
  }
}

function persistForecast(result: RewardForecastResponse): void {
  if (
    typeof window === 'undefined' ||
    result.status !== 'ready' ||
    result.modelVersion !== PUBLIC_ACTIVE_FORECAST_MODEL_VERSION ||
    forecastSnapshotAgeMs(result.generatedAt, Date.now()) === null
  ) {
    return;
  }

  try {
    const payload: PersistedRewardForecast = {
      savedAt: Date.now(),
      forecast: result,
    };
    window.localStorage.setItem(
      PERSISTED_FORECAST_STORAGE_KEY,
      JSON.stringify(payload),
    );
  } catch {
    // Private browser modes may disable storage. Memory and a live API read
    // remain safe; historical cohort estimates are never restored.
  }
}

// Only cold visits without a valid SSR or browser quote use this small,
// read-only request. It is independent of the wallet startup gate and
// never replaces a ready value from the regular shared endpoint.
function requestFirstVisibleForecast(): Promise<RewardForecastResponse | null> {
  const existing = pickPreferredForecast(cachedForecast);
  if (existing?.status === 'ready') return Promise.resolve(existing);
  if (inFlightFirstVisibleForecast) return inFlightFirstVisibleForecast;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5_000);
  inFlightFirstVisibleForecast = fetch('/api/rewards/estimate?snapshot=1', {
    signal: controller.signal,
  })
    .then(async (response) => response.ok
      ? normalizeForecastResponse(await response.json())
      : null)
    .then((result) => {
      const current = pickPreferredForecast(cachedForecast);
      if (current?.status === 'ready') return current;
      if (result?.status !== 'ready') return null;
      cachedForecast = result;
      cachedForecastAt = Date.now();
      persistForecast(result);
      return result;
    })
    .catch(() => null)
    .finally(() => {
      window.clearTimeout(timer);
      inFlightFirstVisibleForecast = null;
    });
  return inFlightFirstVisibleForecast;
}

function requestForecast(
  bypassMemoryCache = false,
): Promise<RewardForecastResponse> {
  const now = Date.now();

  if (
    !bypassMemoryCache &&
    cachedForecast &&
    cachedForecast.status === 'ready' &&
    !isRewardForecastStale({
      generatedAt: cachedForecast.generatedAt,
      stale: cachedForecast.stale,
      nowMs: now,
    }) &&
    now - cachedForecastAt < CLIENT_FORECAST_CACHE_MS
  ) {
    return Promise.resolve(cachedForecast);
  }

  if (inFlightForecast) return inFlightForecast;

  // Focus and visibility events often arrive together. Reuse a recent
  // successful read instead of generating redundant HTTP requests.
  if (
    bypassMemoryCache &&
    cachedForecast?.status === 'ready' &&
    !isRewardForecastStale({
      generatedAt: cachedForecast.generatedAt,
      stale: cachedForecast.stale,
      nowMs: now,
    }) &&
    now - cachedForecastAt < 60_000
  ) {
    return Promise.resolve(cachedForecast);
  }

  // Never force a per-user funding/chain check. The server's shared public
  // cache and bounded snapshot writer handle scale without new infra.
  inFlightForecast = fetch(
    '/api/rewards/estimate',
  )
    .then(async (response) => {
      if (!response.ok) {
        throw new Error('Reward forecast request failed.');
      }

      const result = normalizeForecastResponse(await response.json());
      if (!result) {
        throw new Error('Reward forecast response is malformed.');
      }
      return result;
    })
    .then((result) => {
      // An out-of-order response must not replace a newer known snapshot.
      const preferred = pickPreferredForecast(cachedForecast, result) ?? result;
      cachedForecast = preferred;
      if (preferred === result) {
        cachedForecastAt = Date.now();
        persistForecast(result);
      }
      window.dispatchEvent(
        new CustomEvent<RewardForecastResponse>(
          REWARD_FORECAST_UPDATED_EVENT,
          { detail: preferred },
        ),
      );
      return preferred;
    })
    .finally(() => {
      inFlightForecast = null;
    });

  return inFlightForecast;
}

export function PublicRewardForecastCard({
  locale,
  rewardForecastPreview = false,
  initialForecast = null,
}: {
  locale: SupportedLocale;
  rewardForecastPreview?: boolean;
  initialForecast?: FirstPaintPublicRewardForecast | null;
}) {
  const resolvedLocale: SupportedLocale = isLocale(locale)
    ? locale
    : 'en';
  // SSR and first client render share the same validated current-model quote.
  const [forecast, setForecast] = useState<RewardForecastResponse | null>(
    () => rewardForecastPreview
      ? PREVIEW_FORECAST
      : normalizeForecastResponse(initialForecast),
  );
  const [unavailable, setUnavailable] = useState(false);

  // Restore ONLY a validated current-model estimate before paint. Never
  // hydrate the deprecated server-side recipient-floor quote.
  useIsomorphicLayoutEffect(() => {
    if (rewardForecastPreview) {
      setUnavailable(false);
      setForecast(PREVIEW_FORECAST);
      return;
    }

    const restored = readPersistedForecast();
    const seeded = normalizeForecastResponse(initialForecast);
    const preferred = pickPreferredForecast(
      cachedForecast,
      restored,
      seeded,
    );
    if (preferred) {
      cachedForecast = preferred;
      // The client polling path owns later updates, not a duplicate RPC.
      if (seeded && preferred === seeded &&
          !isRewardForecastStale({
            generatedAt: seeded.generatedAt,
            stale: seeded.stale,
            nowMs: Date.now(),
          })) {
        cachedForecastAt = Date.now();
      }
      // Hydration restores an existing value, not a new successful network read.
      // Never renew either the network cache clock or the persisted savedAt.
      setUnavailable(false);
      setForecast(preferred);
    }
  }, [rewardForecastPreview, initialForecast]);

  useEffect(() => {
    if (rewardForecastPreview) return;

    let active = true;
    let scheduled = false;
    let started = false;
    let timeoutId = 0;
    let backgroundRefreshTimeoutId = 0;
    let participationPollId = 0;
    let idleId: number | null = null;

    const applyForecast = (result: RewardForecastResponse) => {
      if (!active) return;
      setUnavailable(false);
      setForecast((current) => pickPreferredForecast(current, result) ?? result);
    };

    const syncRefreshedForecast = (event: Event) => {
      const detail = normalizeForecastResponse(
        (event as CustomEvent<unknown>).detail,
      );
      if (!detail) return;
      applyForecast(detail);
    };

    const loadForecast = async (
      bypassMemoryCache = false,
    ): Promise<boolean> => {
      try {
        const result = await requestForecast(bypassMemoryCache);
        applyForecast(result);
        return true;
      } catch {
        if (!active) return false;

        // A transient RPC/API failure must not blank a previously good public
        // estimate. Keep the last value visible and mark it as stale instead.
        if (
          cachedForecast?.status === 'ready' &&
          forecastSnapshotAgeMs(cachedForecast.generatedAt, Date.now()) !== null
        ) {
          const staleForecast: RewardForecastResponse = {
            ...cachedForecast,
            stale: true,
          };
          cachedForecast = staleForecast;
          setUnavailable(false);
          setForecast(staleForecast);
          return false;
        }

        cachedForecast = null;
        setForecast(null);
        setUnavailable(true);
        return false;
      }
    };

    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadForecast(true);
      }
    };
    const refreshWhenFocused = () => {
      if (document.visibilityState === 'visible') {
        void loadForecast(true);
      }
    };
    const startForecastActivity = () => {
      if (!active || started) return;
      started = true;

      document.addEventListener(
        'visibilitychange',
        refreshWhenVisible,
      );
      window.addEventListener('focus', refreshWhenFocused);

      // First render from the warm cache, then read the shared public
      // snapshot again if the value is old. No per-user on-chain checks.
      void loadForecast().then((loaded) => {
        if (!active || !loaded) return;
        // Fresh snapshots do not need a duplicate public read at startup.
        if (
          cachedForecast &&
          !needsImmediateLiveForecastRefresh({
            generatedAt: cachedForecast.generatedAt,
            status: cachedForecast.status,
            stale: cachedForecast.stale,
            nowMs: Date.now(),
          })
        ) return;
        backgroundRefreshTimeoutId = window.setTimeout(
          () => {
            void loadForecast(true);
          },
          BACKGROUND_PUBLIC_REFRESH_DELAY_MS,
        );
      });

      // All viewers share one CDN-cached public quote. Bypass only local
      // memory while visible; no paid service, new cron or per-user chain RPC.
      participationPollId = window.setInterval(
        () => {
          if (document.visibilityState !== 'visible') return;
          void loadForecast(true);
        },
        PARTICIPATION_REFRESH_MS,
      );
     };
    const scheduleForecastActivity = () => {
      if (!active || scheduled) return;
      scheduled = true;

      const idleWindow = window as IdleWindow;
      if (idleWindow.requestIdleCallback) {
        idleId = idleWindow.requestIdleCallback(
          startForecastActivity,
          { timeout: APP_READY_IDLE_FALLBACK_MS },
        );
        return;
      }

      timeoutId = window.setTimeout(
        startForecastActivity,
        APP_READY_IDLE_FALLBACK_MS,
      );
    };

    window.addEventListener(
      REWARD_FORECAST_UPDATED_EVENT,
      syncRefreshedForecast,
    );

    // Layout hydration has already restored any valid SSR/local quote.
    // A cold miss must not wait for wallet readiness or an idle callback.
    if (pickPreferredForecast(cachedForecast)?.status !== 'ready') {
      void requestFirstVisibleForecast().then((result) => {
        if (!active || result?.status !== 'ready') return;
        setUnavailable(false);
        setForecast((current) =>
          pickPreferredForecast(current)?.status === 'ready' ? current : result,
        );
      });
    }

    if (
      document.documentElement.dataset.veinviteAppReady === 'true'
    ) {
      scheduleForecastActivity();
    } else {
      window.addEventListener(
        APP_READY_EVENT,
        scheduleForecastActivity,
        { once: true },
      );
    }

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      window.clearTimeout(backgroundRefreshTimeoutId);
      window.clearInterval(participationPollId);
      const idleWindow = window as IdleWindow;
      if (idleId !== null && idleWindow.cancelIdleCallback) {
        idleWindow.cancelIdleCallback(idleId);
      }
      window.removeEventListener(
        APP_READY_EVENT,
        scheduleForecastActivity,
      );
      window.removeEventListener(
        REWARD_FORECAST_UPDATED_EVENT,
        syncRefreshedForecast,
      );
      document.removeEventListener(
        'visibilitychange',
        refreshWhenVisible,
      );
      window.removeEventListener('focus', refreshWhenFocused);
    };
  }, [rewardForecastPreview]);

  // The headline shows the realistic participation-aware scenario, not the
  // misleading maximum one-winner payout. Preserve the compact locale copy.
  const t = REWARD_FORECAST_COPY[resolvedLocale];
  const ready = forecast?.status === 'ready';
  const elastic = ready && forecast.elasticEstimate?.mode === 'ELASTIC_SCENARIOS'
    ? forecast.elasticEstimate
    : null;
  const elasticPending = !elastic;
  const stale = ready && forecast.stale === true;
  // A cold visit can legitimately have no validated SSR/local quote yet.
  // Never flash a misleading dash (or a made-up number) before the real
  // shared-pool estimate arrives. Keep the fixed card/amount footprint.
  const amount = elastic
    ? `${formatRewardWei(elastic.displayEstimateWei)} B3TR`
    : '';
  const note = unavailable && !forecast
    ? t.unavailable
    : elasticPending || forecast?.status === 'pending'
      ? t.pendingDescription
      : t.disclaimer;

  return (
    <section
      className="homeRewardEstimateCard"
      aria-live="polite"
      lang={resolvedLocale}
      dir={getLocaleDirection(resolvedLocale)}
      data-home-reward-forecast="true"
      data-forecast-state={
        unavailable && !forecast
          ? 'unavailable'
          : stale
            ? 'stale'
            : ready
              ? 'ready'
              : forecast?.status ?? 'initial'
      }
    >
      <span className="estimateEyebrow">{t.eyebrow}</span>

      <div
        className="estimateAmount"
        data-forecast-amount-ready={elastic ? 'true' : 'false'}
        aria-label={ready && !elasticPending ? amount : t.pendingTitle}
      >
        <strong>{amount}</strong>
      </div>

      <p className="estimateEligibility">{t.eligibility}</p>
      <p
        className={
          unavailable || forecast?.status === 'pending' || stale
            ? 'estimateDisclaimer estimatePending'
            : 'estimateDisclaimer'
        }
      >
        {note}
      </p>

      <style jsx>{`
        :global(.missionCard) {
          display:flex;
          flex-direction:column;
        }
        :global(.missionCard > .missionCopy) {
          order:0;
        }
        :global(.missionCard > .primaryAction),
        :global(.missionCard > .permanentLinkCard),
        :global(.missionCard > .linkErrorCard) {
          order:1;
        }
        :global(.missionCard > .slotsBlock) {
          order:3;
        }
        :global(.missionCard > .rewardsPanel) {
          order:4;
        }
        .homeRewardEstimateCard {
          position:relative;
          z-index:1;
          order:2;
          min-width:0;
          min-height:142px;
          box-sizing:border-box;
          margin-top:17px;
          padding:14px 15px;
          border:1px solid rgba(255,205,80,.22);
          border-radius:18px;
          background:radial-gradient(circle at 92% 8%,rgba(244,183,40,.13),transparent 40%),rgba(244,183,40,.052);
          box-shadow:inset 0 1px 0 rgba(255,255,255,.035);
        }
        .estimateEyebrow {
          display:block;
          max-width:100%;
          color:#f8bc2e;
          font-size:clamp(.57rem,2.5vw,.64rem);
          font-weight:950;
          line-height:1.4;
          letter-spacing:.075em;
          text-transform:uppercase;
          overflow-wrap:normal;
          word-break:normal;
          hyphens:none;
        }
        .estimateAmount {
          min-width:0;
          min-height:35px;
          margin-top:6px;
          display:flex;
          align-items:center;
          direction:ltr;
          unicode-bidi:isolate;
        }
        .estimateAmount strong {
          display:block;
          max-width:100%;
          color:#ffd45f;
          font-size:clamp(1.34rem,6.5vw,1.72rem);
          line-height:1.12;
          font-variant-numeric:tabular-nums;
          letter-spacing:-.04em;
          white-space:nowrap;
          overflow:hidden;
          text-overflow:ellipsis;
        }
        .estimateEligibility {
          margin:7px 0 0;
          color:#d5d0c5;
          font-size:.71rem;
          font-weight:760;
          line-height:1.48;
          overflow-wrap:normal;
          word-break:normal;
          hyphens:none;
          text-wrap:pretty;
        }
        .estimateDisclaimer {
          min-height:1.55em;
          margin:5px 0 0;
          color:#8f8a80;
          font-size:.65rem;
          line-height:1.55;
          overflow-wrap:normal;
          word-break:normal;
          hyphens:none;
          text-wrap:pretty;
        }
        .estimatePending {
          color:#a49e91;
        }
        @media (max-width:420px) {
          .homeRewardEstimateCard {
            min-height:138px;
            padding:13px 14px;
            border-radius:17px;
          }
          .estimateAmount strong {
            font-size:clamp(1.27rem,6.3vw,1.58rem);
          }
        }
        @media (max-width:340px) {
          .homeRewardEstimateCard {
            padding:12px;
          }
          .estimateEyebrow {
            font-size:.55rem;
            letter-spacing:.05em;
          }
          .estimateEligibility {
            font-size:.68rem;
          }
          .estimateDisclaimer {
            font-size:.63rem;
          }
        }
      `}</style>
    </section>
  );
}
