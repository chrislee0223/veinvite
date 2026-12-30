// Pure rules. A finding pauses a reward for review. The announced rules in the database may decide on their own.
export const FAMILY_DEPTH = 5;
export const WATCH_BLOCKS = 259_200;
export const MIN_B3TR_WEI = 500_000_000_000_000_000n;
export const DAY_BLOCKS = 8_640;
const QUICK_CHANGE_MS = 10 * 60 * 1000;
export const MIN_SUPPORT_WEI = { B3TR: 1_000_000_000_000_000_000n, VTHO: 5_000_000_000_000_000_000n };
const GATHER_SECONDS = 30 * 60;
const GATHER_WALLETS = 3;
/** A wallet that this many people pay into is an exchange or a service, not one person's purse. */
export const BUSY_SENDERS = 100;

const COINS = ['B3TR', 'VOT3', 'VET', 'VTHO'] as const;
const NUMBERS = ['friends', 'paidBlocks', 'voteBlocks', 'joinBlocks', 'gatherWallets', 'gatherSeconds', 'sideSeconds', 'sideSpanSeconds',
  'sideApps', 'sideDays', 'sideWindowDays', 'missionSeconds', 'missionApps'] as const;
/** The limits of the announced rules. They are kept in the database and never in this file. */
export type RuleLimits = Record<(typeof NUMBERS)[number], number> & { returnWei: Record<(typeof COINS)[number], bigint> };
export type Rules = { since: number; limits: RuleLimits };

/** One missing or odd limit stops the rules instead of guessing. */
export function readLimits(value: unknown): RuleLimits {
  const row = (value ?? {}) as Record<string, unknown>;
  const wei = (row.returnWei ?? {}) as Record<string, unknown>;
  if (NUMBERS.some(key => !Number.isSafeInteger(row[key]) || Number(row[key]) < 1) ||
      COINS.some(coin => typeof wei[coin] !== 'string' || !/^[1-9]\d*$/u.test(wei[coin] as string))) {
    throw new Error('Automatic rule limits are incomplete');
  }
  return { ...Object.fromEntries(NUMBERS.map(key => [key, Number(row[key])])),
    returnWei: Object.fromEntries(COINS.map(coin => [coin, BigInt(wei[coin] as string)])) } as RuleLimits;
}

export type Support = { sender: string; asset: 'B3TR' | 'VTHO'; totalAmountWei: string; lastTxId?: string };
export type SupportFinding = {
  code: 'INVITER_B3TR_SUPPORT' | 'FAMILY_MISSION_SUPPORT' | 'MEMBER_MISSION_SUPPORT';
  strength: 'MEDIUM' | 'HIGH'; score: number; sender: string;
};
export type Outgoing = { sink: string; block: number; tx: string; second: number; amountWei: string };
export type Gathering = { wallet: string; sink: string; second: number };

/** The wallet itself first, then its inviter, and so on. */
export function closeFamily(
  a: string[], b: string[],
): boolean {
  const known = new Set(a.slice(0, FAMILY_DEPTH + 1));
  return b.slice(0, FAMILY_DEPTH + 1).some(wallet => known.has(wallet));
}

function amount(value: string): bigint {
  return /^\d+$/u.test(value) ? BigInt(value) : 0n;
}

/** Gas from the invite line above is ordinary help and never a finding. */
export function supportFindings(
  line: string[], sources: Support[], memberLines: Map<string, string[]>,
): SupportFinding[] {
  const inviter = line[1];
  const found = new Map<string, SupportFinding>();
  for (const source of sources) {
    const minimum = MIN_SUPPORT_WEI[source.asset];
    if (minimum === undefined || source.sender === line[0] || amount(source.totalAmountWei) < minimum ||
      (source.asset === 'VTHO' && line.includes(source.sender))) continue;
    if (source.sender === inviter) {
      found.set(source.sender, { code: 'INVITER_B3TR_SUPPORT', strength: 'MEDIUM', score: 28, sender: source.sender });
      continue;
    }
    const senderLine = memberLines.get(source.sender);
    if (!senderLine) continue;
    found.set(source.sender, closeFamily(line, senderLine)
      ? { code: 'FAMILY_MISSION_SUPPORT', strength: 'HIGH', score: 60, sender: source.sender }
      : { code: 'MEMBER_MISSION_SUPPORT', strength: 'MEDIUM', score: 30, sender: source.sender });
  }
  return [...found.values()];
}

/** Different friends sending to one plain wallet within a short time. */
export function gatheringSinks(wallet: string, rows: Gathering[], least = GATHER_WALLETS, seconds = GATHER_SECONDS): string[] {
  const sinks = new Set(rows.filter(row => row.wallet === wallet).map(row => row.sink));
  return [...sinks].filter(sink => {
    const same = rows.filter(row => row.sink === sink);
    return same.some(first => {
      const window = same.filter(row => row.second >= first.second && row.second <= first.second + seconds);
      const wallets = new Set(window.map(row => row.wallet));
      return wallets.has(wallet) && wallets.size >= least;
    });
  });
}

export type Funded = { code: string; vote: number; blocks: number[] };

/** One sender paid for several friends in a short time, and several of those voted together. */
export function fundedTogether(code: string, rows: Funded[], limits: RuleLimits): string[] {
  const starts = rows.flatMap(row => row.blocks);
  for (const start of starts) {
    const paid = rows.filter(row => row.blocks.some(block => block >= start && block <= start + limits.paidBlocks));
    if (!paid.some(row => row.code === code)) continue;
    for (const first of paid) {
      const voted = new Set(paid.filter(row => row.vote >= first.vote && row.vote <= first.vote + limits.voteBlocks).map(row => row.code));
      if (voted.size >= limits.friends && voted.has(code)) return [...voted].filter(other => other !== code).sort();
    }
  }
  return [];
}

export type AppUse = { app: string; second: number };

/**
 * Uses of one wallet that the other wallet matched in the same app within the given time. Some apps pay everybody in
 * one block. Such a payment says nothing about the people, so it does not count for either wallet.
 */
export function matchedUses(own: AppUse[], other: AppUse[], seconds: number): AppUse[] {
  const key = (row: AppUse) => row.app + row.second;
  const [mine, theirs] = [new Set(own.map(key)), new Set(other.map(key))];
  const single = other.filter(row => !mine.has(key(row)));
  return own.filter(use => !theirs.has(key(use)) &&
    single.some(row => row.app === use.app && Math.abs(row.second - use.second) <= seconds));
}

const appsOf = (rows: AppUse[]) => new Set(rows.map(row => row.app)).size;

/**
 * Two wallets going through different apps side by side, on several days. One shared app means nothing, because
 * popular apps have busy hours. Returns the last such moment, or null.
 */
export function sideBySide(own: AppUse[], other: AppUse[], limits: RuleLimits): number | null {
  const both = matchedUses(own, other, limits.sideSeconds);
  const days = new Map<number, number>();
  for (const { second } of both) {
    const span = both.filter(row => row.second >= second && row.second <= second + limits.sideSpanSeconds);
    if (appsOf(span) >= limits.sideApps) days.set(Math.floor(second / 86_400), Math.max(...span.map(row => row.second)));
  }
  const sorted = [...days.keys()].sort((a, b) => a - b);
  for (const first of sorted.reverse()) {
    const near = [...days.keys()].filter(day => day >= first && day < first + limits.sideWindowDays);
    if (near.length >= limits.sideDays) return days.get(Math.max(...near))!;
  }
  return null;
}

/** Two friends of one inviter doing the same apps at nearly the same time during their missions. */
export function missionsTogether(own: AppUse[], other: AppUse[], limits: RuleLimits): boolean {
  return appsOf(matchedUses(own, other, limits.missionSeconds)) >= limits.missionApps;
}

export type Seen = { first_seen_at: string; last_seen_at: string };

/** Only the first and last visit are known. Two of those close together mean one person changed wallets. */
export function changedQuickly(a: Seen, b: Seen): boolean {
  const times = (row: Seen) => [Date.parse(row.first_seen_at), Date.parse(row.last_seen_at)];
  return times(a).some(x => times(b).some(y => Math.abs(x - y) <= QUICK_CHANGE_MS));
}

/** Nothing new is read once the watch after the vote is over. */
export function watchEnd(voteBlock: number | null, finalized: number): number {
  return voteBlock === null ? finalized : Math.min(finalized, voteBlock + WATCH_BLOCKS);
}

const DAY = 24 * 60 * 60 * 1000;
const RECHECK = 6 * 60 * 60 * 1000;

/** How long a stored verdict may wait for its routine recheck. Null means no more routine rechecks. */
export function routineRecheckMs(voteCompletedAt: string | null, now: number, state: string | null): number | null {
  if (!voteCompletedAt) return DAY;
  const voted = Date.parse(voteCompletedAt);
  if (state === 'CLEAR' && Number.isFinite(voted)) {
    if (now - voted > 31 * DAY) return null;
    if (now - voted > 14 * DAY) return DAY;
  }
  return RECHECK;
}
