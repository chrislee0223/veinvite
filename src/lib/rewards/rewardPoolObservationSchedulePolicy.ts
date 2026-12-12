// Display-only cadence. Keep well inside the authoritative SQL 75-minute limit.
export const REWARD_POOL_OBSERVATION_REFRESH_AGE_MS = 30 * 60_000;
export const REWARD_POOL_OBSERVATION_CHECK_INTERVAL_SECONDS = 15 * 60;

export function isRewardPoolObservationRefreshDue(
  generatedAt: string | null | undefined,
  nowMs: number,
): boolean {
  const at = typeof generatedAt === 'string' ? Date.parse(generatedAt) : NaN;
  const ageMs = nowMs - at;
  return !Number.isFinite(ageMs) ||
    ageMs < -2 * 60_000 ||
    ageMs >= REWARD_POOL_OBSERVATION_REFRESH_AGE_MS;
}
