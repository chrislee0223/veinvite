import {
  NextRequest,
  NextResponse,
} from 'next/server';

import { enforceRateLimits } from '@/lib/rateLimitServer';
import {
  syncVeInviteAllocationReceipts,
} from '@/lib/rewards/allocationAccounting';
import {
  readVeInviteRewardPoolStatus,
  VEINVITE_APP_ID,
} from '@/lib/rewards/onchainPool';
import {
  REWARD_POOL_OBSERVATION_MODEL_VERSION,
} from '@/lib/rewards/rewardPoolObservation';
import {
  readPredictiveRewardPlanning,
} from '@/lib/rewards/predictivePlanning';
import {
  readLatestRewardPoolObservation,
  refreshRewardPoolObservation,
  type RewardPoolObservation,
} from '@/lib/rewards/rewardPoolObservation';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { PUBLIC_ACTIVE_FORECAST_MODEL_VERSION } from '@/lib/rewards/activeSharedPoolForecast';
import { readElasticPublicPreview, type ElasticPublicPreview } from '@/lib/rewards/publicElasticForecastReader';
import { forecastSnapshotAgeMs } from '@/lib/rewards/rewardForecastCacheGuards';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';

export const dynamic = 'force-dynamic';

const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=3600';
const FORCE_CACHE_CONTROL = 'private, no-store, max-age=0';
const ELASTIC_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=120';
const FORECAST_REFRESH_WINDOW_SECONDS = 15 * 60;
const FIRST_VISIBLE_CACHE_CONTROL = 'public, s-maxage=15, stale-while-revalidate=15';
const FIRST_VISIBLE_READ_BUDGET_MS = 2_500;

type EstimateReason =
  | 'awaiting_first_allocation'
  | 'insufficient_reward_data';

type FundingCheckResult =
  | 'changed'
  | 'unchanged'
  | 'unavailable';

function pendingResponse(
  reason: EstimateReason,
  cacheControl = CACHE_CONTROL,
) {
  return NextResponse.json(
    {
      generatedAt: new Date().toISOString(),
      status: 'pending' as const,
      reason,
      basisRoundId: null,
      projectedFundingRoundId: null,
      earliestCompletionRoundId: null,
      estimatedRewardWei: null,
      estimatedRewardLowWei: null,
      estimatedRewardHighWei: null,
      expectedRecipients: null,
      recipientLow: null,
      recipientHigh: null,
      allocationSampleCount: 0,
      recipientHistoryRoundCount: 0,
      modelVersion: null,
      stale: false,
    },
    {
      headers: {
        'Cache-Control': cacheControl,
      },
    },
  );
}

async function readyResponse(
  snapshot: RewardPoolObservation,
  stale: boolean,
  network: string,
  cacheControl = CACHE_CONTROL,
  preloadedElasticEstimate?: ElasticPublicPreview | null,
) {
  const elasticEstimate = preloadedElasticEstimate === undefined
    ? await readElasticPublicPreview(network)
    : preloadedElasticEstimate;
  // The physical-pool observation supplies the verified physical-pool
  // observation, but MUST NOT supply a per-person reward amount.
  const publicEstimateWei = elasticEstimate?.mode === 'ELASTIC_SCENARIOS'
    ? elasticEstimate.displayEstimateWei
    : null;
  const effectiveCacheControl = elasticEstimate && cacheControl === CACHE_CONTROL
    ? ELASTIC_CACHE_CONTROL
    : cacheControl;
  return NextResponse.json(
    {
      generatedAt: snapshot.generatedAt,
      status: publicEstimateWei === null ? 'pending' as const : 'ready' as const,
      reason: publicEstimateWei === null ? 'CURRENT_SHARED_POOL_ESTIMATE_UNAVAILABLE' : null,
      basisRoundId: snapshot.basisAllocationRoundId,
      projectedFundingRoundId: snapshot.projectedFundingRoundId,
      earliestCompletionRoundId: snapshot.earliestCompletionRoundId,
      estimatedRewardWei: publicEstimateWei,
      elasticEstimate,
      // Deprecated fallback quotes and historical recipient floors are not
      // part of the public reward contract and must never be surfaced.
      estimatedRewardLowWei: null,
      estimatedRewardHighWei: null,
      expectedRecipients: elasticEstimate?.mode === 'ELASTIC_SCENARIOS'
        ? elasticEstimate.projectedRecipients : null,
      recipientLow: null,
      recipientHigh: null,
      allocationSampleCount: 0,
      recipientHistoryRoundCount: 0,
      modelVersion: publicEstimateWei === null
        ? null : PUBLIC_ACTIVE_FORECAST_MODEL_VERSION,
      stale,
    },
    {
      headers: {
        'Cache-Control': effectiveCacheControl,
      },
    },
  );
}

function isFresh(snapshot: RewardPoolObservation): boolean {
  if (snapshot.modelVersion !== REWARD_POOL_OBSERVATION_MODEL_VERSION) {
    return false;
  }

  const generatedAt = Date.parse(snapshot.generatedAt);
  if (Number.isNaN(generatedAt)) return false;
  return Date.now() - generatedAt < FORECAST_REFRESH_WINDOW_SECONDS * 1_000;
}

async function bestEffortAllocationSync() {
  try {
    await syncVeInviteAllocationReceipts();
  } catch (error) {
    console.warn('Reward forecast allocation sync failed:', error);
  }
}

function snapshotString(
  value: unknown,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const normalized = String(value);
  return /^-?\d+$/.test(normalized)
    ? BigInt(normalized).toString()
    : null;
}

async function readLatestForecastFundingInput(input: {
  network: string;
  appId: string;
}): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin
    .from('reward_pool_observations')
    .select('input_snapshot')
    .eq('network', input.network)
    .eq('app_id', input.appId)
    .order('generated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Reward forecast funding input could not be loaded: ${error.message}`,
    );
  }

  const raw =
    data &&
    typeof data === 'object' &&
    !Array.isArray(data)
      ? (data as { input_snapshot?: unknown })
          .input_snapshot
      : null;

  return raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw)
      ? raw as Record<string, unknown>
      : null;
}

async function checkLiveFunding(
  snapshot: RewardPoolObservation,
  network: string,
): Promise<FundingCheckResult> {
  try {
    const pool = await readVeInviteRewardPoolStatus();
    if (pool.network !== network || pool.appId !== VEINVITE_APP_ID) {
      throw new Error('Reward forecast live pool identity does not match the current app.');
    }

    if (pool.effectiveRewardPoolWei !== snapshot.observedPoolBalanceWei) {
      return 'changed';
    }

    const planning = await readPredictiveRewardPlanning({
      network,
      appId: VEINVITE_APP_ID,
      observedPoolBalanceWei: pool.effectiveRewardPoolWei,
    });

    if (
      !planning.forecast ||
      !planning.latestAllocation ||
      !planning.rewardCohortRoundId
    ) {
      return 'unavailable';
    }

    const fundingInput =
      await readLatestForecastFundingInput({
        network,
        appId: VEINVITE_APP_ID,
      });

    if (!fundingInput) {
      return 'changed';
    }

    const snapshotRound =
      snapshotString(
        fundingInput.rewardCohortRoundId,
      );
    const snapshotOfficial =
      snapshotString(
        fundingInput.officialAllocationWei,
      );
    const snapshotAdjustment =
      snapshotString(
        fundingInput.fundingAdjustmentWei,
      );
    const snapshotReserveNetFlow =
      snapshotString(
        fundingInput.reserveNetFlowWei,
      );
    const snapshotDesignated =
      snapshotString(
        fundingInput.designatedBudgetWei,
      );
    const snapshotCommitted =
      snapshotString(
        fundingInput.cohortReservedWei,
      );
    const snapshotReservedExisting =
      snapshotString(
        fundingInput.reservedExistingWei,
      );

    const changed =
      snapshotRound !==
        planning.rewardCohortRoundId ||
      snapshotOfficial !==
        planning.latestAllocation.rewardsAllocationWei ||
      snapshotAdjustment !==
        planning.fundingAdjustmentWei ||
      snapshotReserveNetFlow !==
        planning.reserveNetFlowWei ||
      snapshotDesignated !==
        planning.designatedBudgetWei ||
      snapshotCommitted !==
        planning.cohortReservedWei ||
      snapshotReservedExisting !==
        planning.reservedExistingWei;

    return changed ? 'changed' : 'unchanged';
  } catch (error) {
    // A transient node read must never blank a previously valid public
    // estimate. Explicit refresh callers receive the last value as stale and
    // can retry later while the normal snapshot path remains cheap.
    console.warn('Reward forecast live funding check failed:', error);
    return 'unavailable';
  }
}

// Cold Home fallback: read the same current-model quote as SSR, without
// waiting for allocation sync, physical-pool RPC, rate-limit writes or a
// new observation. The normal shared endpoint still owns funding refresh.
async function readFirstVisibleForecast(network: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FIRST_VISIBLE_READ_BUDGET_MS);
  try {
    const [snapshot, elastic] = await Promise.all([
      readLatestRewardPoolObservation({
        network, appId: VEINVITE_APP_ID, signal: controller.signal,
      }),
      readElasticPublicPreview(network, controller.signal),
    ]);
    if (!snapshot ||
        snapshot.modelVersion !== REWARD_POOL_OBSERVATION_MODEL_VERSION ||
        forecastSnapshotAgeMs(snapshot.generatedAt, Date.now()) === null ||
        elastic?.mode !== 'ELASTIC_SCENARIOS') {
      return pendingResponse('insufficient_reward_data', FORCE_CACHE_CONTROL);
    }
    return await readyResponse(
      snapshot, !isFresh(snapshot), network, FIRST_VISIBLE_CACHE_CONTROL, elastic,
    );
  } catch (error) {
    if (!controller.signal.aborted) {
      console.warn('First-visible reward forecast unavailable:', error);
    }
    return pendingResponse('insufficient_reward_data', FORCE_CACHE_CONTROL);
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: NextRequest) {
  const { network } = getVeBetterNetworkConfig();
  if (request.nextUrl.searchParams.get('snapshot') === '1' &&
      !request.nextUrl.searchParams.has('refresh')) {
    return readFirstVisibleForecast(network);
  }
  const refreshRequested = request.nextUrl.searchParams.has('refresh');
  const responseCacheControl = refreshRequested
    ? FORCE_CACHE_CONTROL
    : CACHE_CONTROL;
  let previousSnapshot: RewardPoolObservation | null = null;

  try {
    previousSnapshot = await readLatestRewardPoolObservation({
      network,
      appId: VEINVITE_APP_ID,
    });

    // Normal Home reads should never wait on VeChain RPC when a compatible,
    // fresh server snapshot already exists. Live pool verification is reserved
    // for the client's explicit background refresh path.
    if (
      previousSnapshot &&
      isFresh(previousSnapshot) &&
      !refreshRequested
    ) {
      return await readyResponse(previousSnapshot, false, network, responseCacheControl);
    }

    // Manual refresh endpoint remains compatible, but public callers
    // share one distributed heavy funding check per forecast window. The Home
    // client uses only the shared CDN path, never this expensive private path.
    const sharedLiveCheckGate =
      refreshRequested && previousSnapshot
        ? await enforceRateLimits([{
            scope: 'public-reward-forecast-live-read',
            subject: `${network}:${VEINVITE_APP_ID}`,
            limit: 1,
            windowSeconds: FORECAST_REFRESH_WINDOW_SECONDS,
          }])
        : null;
    const fundingCheck =
      refreshRequested && previousSnapshot && !sharedLiveCheckGate
        ? await checkLiveFunding(previousSnapshot, network)
        : 'unchanged';
    const fundingChanged = fundingCheck === 'changed';

    if (
      refreshRequested &&
      previousSnapshot &&
      isFresh(previousSnapshot) &&
      fundingCheck === 'unavailable'
    ) {
      return await readyResponse(previousSnapshot, true, network, responseCacheControl);
    }

    if (
      previousSnapshot &&
      isFresh(previousSnapshot) &&
      !fundingChanged
    ) {
      return await readyResponse(previousSnapshot, false, network, responseCacheControl);
    }

    const limited = await enforceRateLimits([
      {
        scope: 'public-reward-forecast-refresh',
        subject: `${network}:${VEINVITE_APP_ID}`,
        limit: 1,
        windowSeconds: FORECAST_REFRESH_WINDOW_SECONDS,
      },
    ]);

    // A confirmed physical pool change or logical cohort-funding change is a
    // funding event, so it may bypass the normal hourly forecasting throttle.
    // Reserve ledger movement does not change the on-chain pool balance, hence
    // the explicit refresh path also compares the live cohort pricing basis.
    if (
      fundingChanged ||
      !limited ||
      !previousSnapshot ||
      previousSnapshot.modelVersion !== REWARD_POOL_OBSERVATION_MODEL_VERSION
    ) {
      await bestEffortAllocationSync();

      try {
        const refreshed = await refreshRewardPoolObservation({
          network,
          appId: VEINVITE_APP_ID,
        });

        if (refreshed) {
          return await readyResponse(refreshed, false, network, responseCacheControl);
        }
      } catch (refreshError) {
        if (!previousSnapshot) throw refreshError;
        console.warn('Reward forecast refresh failed; serving the last snapshot:', refreshError);
      }
    }

    if (previousSnapshot) {
      return await readyResponse(previousSnapshot, true, network, responseCacheControl);
    }

    return pendingResponse(
      'awaiting_first_allocation',
      responseCacheControl,
    );
  } catch (error) {
    console.error('Public reward forecast request failed:', error);

    if (previousSnapshot) {
      return await readyResponse(previousSnapshot, true, network, responseCacheControl);
    }

    return NextResponse.json(
      {
        error: 'The reward estimate is temporarily unavailable.',
      },
      {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
