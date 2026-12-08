/**
 * Shared fail-closed network identity predicate for multilevel staging.
 * Accepted testnet labels are NOT interchangeable. A testnet-staging
 * request must never be rehearsed under an ordinary testnet provider.
 * Does not grant any database/payout capability.
 */
export function isExactMultilevelPreviewNetwork(
  requestedNetwork:unknown,
  configuredNetwork:unknown,
):boolean {
  return (requestedNetwork==='testnet'||requestedNetwork==='testnet-staging') &&
    requestedNetwork===configuredNetwork;
}
