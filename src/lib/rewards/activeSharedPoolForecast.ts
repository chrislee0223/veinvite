/**
 * Public participation guidance, NEVER an immutable payout quote.
 *
 * Count valid two-round mission progress even after the acceptance-age cutoff.
 * Preserve recent accepted invitations (including 0 missions), but never count
 * an expired bound original attempt, unopened slot or hypothetical newcomer.
 * Settlement remains exclusively with the canonical server-side writer.
 */
export const PUBLIC_ACTIVE_FORECAST_MODEL_VERSION = 'shared-pool-mission-window-v8';
export type ActiveReferralForecastRow = {
  invite_code?: string;
  retry_active?: boolean;
  reward_cohort_round_id?: number | null;
  created_at?: string | null;
  slot_released_at?: string | null;
  status: string | null;
  sybil_status: string | null;
  reward_status: string | null;
  ineligible_at: string | null;
  apps_completed: number | null;
  activated_at: string | null;
  apps_completed_at: string | null;
  vote_completed_at: string | null;
  vote_round_id: number | null;
};

export const ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const FUTURE_SKEW_MS = 5 * 60 * 1000;

function isRecentlyActive(value: string | null, cutoff: number, nowMs: number): boolean {
  if (!value) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) &&
    timestamp >= cutoff && timestamp <= nowMs + FUTURE_SKEW_MS;
}

function activeSharedPoolReferrals(
  rows: readonly ActiveReferralForecastRow[],
  currentRoundId: number,
  nowMs: number,
): readonly ActiveReferralForecastRow[] {
  if (!Number.isSafeInteger(currentRoundId) || currentRoundId < 1 ||
      !Number.isFinite(nowMs)) {
    throw new Error('Invalid reward forecast context');
  }
  const cutoff = nowMs - ACTIVE_WINDOW_MS;
  return rows.filter((row) => {
    if (row.status !== 'ACTIVATING' && row.status !== 'COMPLETED') return false;
    if (row.sybil_status === 'BLOCKED' || row.sybil_status === 'REVIEW' ||
        row.ineligible_at != null ||
        // Canonical reservation and full recovery settlement release the slot
        // in the same transaction. Its funds are no longer in free capacity.
        row.slot_released_at != null ||
        row.reward_status === 'PAID' || row.reward_status === 'FORFEITED') return false;
    // A verified completion in this round remains a possible recipient even
    // if its original invitation was created in an older round.
    if (row.status === 'COMPLETED' && row.vote_round_id === currentRoundId) {
      return true;
    }
    if (row.status !== 'ACTIVATING') return false;
    // A reset itself is not new participation. Require a fresh, durable dApp event.
    if (row.retry_active === true) return true;
    // Original entry binding is immutable. A bound original attempt is
    // valid only in its entry round and the immediately following round.
    // The retry projection above is authoritative for later attempts.
    const entryRound = row.reward_cohort_round_id;
    if (entryRound != null) {
      if (!Number.isSafeInteger(entryRound) || entryRound < 1 ||
          (entryRound !== currentRoundId && entryRound !== currentRoundId - 1)) return false;
      if (row.reward_status === 'PENDING' &&
          Number.isSafeInteger(row.apps_completed) &&
          Number(row.apps_completed) >= 1 && Number(row.apps_completed) <= 3) return true;
    }
    // Preserve the existing recently accepted (even 0 missions) estimate
    // for valid entries and legacy/unbound rows; never extend it based on
    // historical progress alone.
    return isRecentlyActive(row.activated_at, cutoff, nowMs);
  });
}

export function countActiveSharedPoolReferrals(
  rows: readonly ActiveReferralForecastRow[],
  currentRoundId: number,
  nowMs: number,
): number {
  return activeSharedPoolReferrals(rows,currentRoundId,nowMs).length;
}

export function estimateActiveSharedPoolReward(
  oneWinnerWei: string,
  xReservePerWinnerWei: string,
  recentAcceptedCount: number,
): { estimatedRewardWei: string; projectedRecipients: number } {
  if (!/^(0|[1-9][0-9]*)$/.test(oneWinnerWei) ||
      !/^(0|[1-9][0-9]*)$/.test(xReservePerWinnerWei) ||
      !Number.isSafeInteger(recentAcceptedCount) ||
      recentAcceptedCount < 0 || recentAcceptedCount >= 999) {
    throw new Error('Invalid public shared-pool estimate input');
  }
  // The minimum one-winner scenario is illustrative when nobody has joined.
  // Count actual recent acceptances without inventing future participants.
  // This is a public guide, not a reservation or guaranteed payout.
  const projectedRecipients = Math.max(1, recentAcceptedCount);
  if (oneWinnerWei === '0') {
    return { estimatedRewardWei: '0', projectedRecipients };
  }
  const one = BigInt(oneWinnerWei);
  const x = BigInt(xReservePerWinnerWei);
  const count = BigInt(projectedRecipients);
  const capacity = one + x;
  const afterX = capacity - count * x;
  return {
    estimatedRewardWei: (afterX > 0n ? afterX / count : 0n).toString(),
    projectedRecipients,
  };
}

/** Private server-side forecast; existing invitations retain their enrollment policy.
 * The UI receives only the resulting amount, not the cutover or policy split.
 * No immutable payout authority is granted to this estimate.
 */
export function estimatePolicyAwareActiveSharedPoolReward(
  capacityWei: string,
  legacyReserveWei: string,
  rows: readonly ActiveReferralForecastRow[],
  currentRoundId: number,
  nowMs: number,
  cutoverAt: string | null,
  sunsetAt: string | null,
): { estimatedRewardWei: string; projectedRecipients: number } {
  if (!/^(0|[1-9][0-9]*)$/.test(capacityWei) ||
      !/^(0|[1-9][0-9]*)$/.test(legacyReserveWei)) {
    throw new Error('Invalid policy-aware capacity');
  }
  const cutover = cutoverAt === null ? null : Date.parse(cutoverAt);
  const sunset = sunsetAt === null ? null : Date.parse(sunsetAt);
  if ((cutover !== null && !Number.isFinite(cutover)) ||
      (sunset !== null && (!Number.isFinite(sunset) || cutover === null || sunset <= cutover))) {
    throw new Error('Invalid private reward policy window');
  }
  const active = activeSharedPoolReferrals(rows,currentRoundId,nowMs);
  if (active.length >= 999) throw new Error('Too many active referrals');
  const isLegacy = (created: number) =>
    cutover === null || created < cutover || (sunset !== null && created >= sunset);
  const legacyCount = active.length === 0
    ? Number(isLegacy(nowMs))
    : active.filter(row => {
        const created = row.created_at ? Date.parse(row.created_at) : NaN;
        if (!Number.isFinite(created)) throw new Error('Missing invite policy creation time');
        return isLegacy(created);
      }).length;
  const projectedRecipients = Math.max(1,active.length);
  const available = BigInt(capacityWei)-BigInt(legacyCount)*BigInt(legacyReserveWei);
  return {
    estimatedRewardWei: (available > 0n ? available/BigInt(projectedRecipients) : 0n).toString(),
    projectedRecipients,
  };
}

export type PublicRewardEstimateScope = 'UNCOMMITTED_CAPACITY' | 'PROTECTED_CURRENT_WINDOW';

/** Select the existing protected quote without treating it as free money.
 * The SQL reader matches immutable membership to the live vote window.
 * No protected funds enter any prospective/new-participant scenario.
 */
export function selectPublicRewardDisplay(
  raw: { protectedQuoteWei?: unknown; protectedParticipantCount?: unknown },
  free: { estimatedRewardWei: string; projectedRecipients: number },
): { estimatedRewardWei: string; projectedRecipients: number; estimateScope: PublicRewardEstimateScope } {
  const amount = raw.protectedQuoteWei;
  const count = raw.protectedParticipantCount;
  if (amount === undefined && count === undefined ||
      amount === null && count === 0) {
    return { ...free, estimateScope: 'UNCOMMITTED_CAPACITY' };
  }
  if (typeof amount !== 'string' || !/^[1-9][0-9]*$/.test(amount) ||
      typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > 5000) {
    throw new Error('Invalid protected reward estimate');
  }
  return { estimatedRewardWei: amount, projectedRecipients: count, estimateScope: 'PROTECTED_CURRENT_WINDOW' };
}
