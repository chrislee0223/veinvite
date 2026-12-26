/** Admission uses the first mission start, including when a later attempt succeeds. */
export function isFiveLevelOnboarding(
  originalStartRound: number | null,
  firstFiveLevelRound: number | null,
  dappRound: number,
  originalStartMs: number | null,
  activatedAtMs: number | null,
): boolean {
  return originalStartRound !== null && firstFiveLevelRound !== null &&
    Number.isSafeInteger(originalStartRound) && Number.isSafeInteger(firstFiveLevelRound) &&
    Number.isSafeInteger(dappRound) && firstFiveLevelRound >= 1 &&
    originalStartRound >= firstFiveLevelRound && originalStartRound <= dappRound &&
    originalStartMs !== null && activatedAtMs !== null &&
    Number.isSafeInteger(originalStartMs) && Number.isSafeInteger(activatedAtMs) &&
    activatedAtMs > 0 && originalStartMs >= activatedAtMs;
}

/**
 * FULL uses the five-level split. LEADER_ONLY is a mission started before the cutover and
 * first completed after it: the old policy pays it once, and it still counts for the leader
 * ranking of its completion round. Anything unclear returns null and stays out of the ledger.
 */
export function onboardingTerms(
  originalStartRound: number | null,
  firstFiveLevelRound: number | null,
  dappRound: number,
  originalStartMs: number | null,
  activatedAtMs: number | null,
): 'FULL' | 'LEADER_ONLY' | null {
  if (isFiveLevelOnboarding(originalStartRound, firstFiveLevelRound, dappRound,
    originalStartMs, activatedAtMs)) return 'FULL';
  if (originalStartRound === null || firstFiveLevelRound === null ||
    originalStartMs === null || activatedAtMs === null ||
    ![originalStartRound, firstFiveLevelRound, dappRound, originalStartMs, activatedAtMs]
      .every(n => Number.isSafeInteger(n) && n > 0)) return null;
  // The vote that completes a mission belongs to the round after its dApp activity.
  return originalStartRound < firstFiveLevelRound && originalStartRound <= dappRound &&
    dappRound + 1 >= firstFiveLevelRound && originalStartMs < activatedAtMs ? 'LEADER_ONLY' : null;
}
