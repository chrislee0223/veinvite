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
