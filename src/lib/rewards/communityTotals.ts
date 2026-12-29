export type CommunityTotals = { joined: number; active: number };

const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/** Two whole numbers, the second a part of the first. Anything else is not shown. */
export function communityTotals(data: unknown): CommunityTotals | undefined {
  const { joined, active } = (data ?? {}) as Record<string, unknown>;
  return count(joined) && count(active) && active <= joined ? { joined, active } : undefined;
}
