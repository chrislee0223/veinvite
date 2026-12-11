/** Admission uses the first mission start, including when a later attempt succeeds. */
export function isFiveLevelOnboarding(
  originalStartRound: number | null,
  firstFiveLevelRound: number | null,
  dappRound: number,
): boolean {
  return originalStartRound !== null && firstFiveLevelRound !== null &&
    Number.isSafeInteger(originalStartRound) && Number.isSafeInteger(firstFiveLevelRound) &&
    Number.isSafeInteger(dappRound) && firstFiveLevelRound >= 1 &&
    originalStartRound >= firstFiveLevelRound && originalStartRound <= dappRound;
}
