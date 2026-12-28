// Pure rules. A finding pauses a reward for review. It never restricts a wallet by itself.
export const FAMILY_DEPTH = 5;
export const WATCH_BLOCKS = 259_200;
export const MIN_B3TR_WEI = 500_000_000_000_000_000n;
const MIN_SUPPORT_WEI = { B3TR: 1_000_000_000_000_000_000n, VTHO: 5_000_000_000_000_000_000n };
const GATHER_SECONDS = 30 * 60;
const GATHER_WALLETS = 3;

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

/** Gas from the direct inviter is ordinary help and never a finding. */
export function supportFindings(
  line: string[], sources: Support[], memberLines: Map<string, string[]>,
): SupportFinding[] {
  const inviter = line[1];
  const found = new Map<string, SupportFinding>();
  for (const source of sources) {
    const minimum = MIN_SUPPORT_WEI[source.asset];
    if (minimum === undefined || source.sender === line[0] || amount(source.totalAmountWei) < minimum) continue;
    if (source.sender === inviter) {
      if (source.asset === 'B3TR') found.set(source.sender, {
        code: 'INVITER_B3TR_SUPPORT', strength: 'MEDIUM', score: 28, sender: source.sender });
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

/** Three different friends sending to one plain wallet within half an hour. */
export function gatheringSinks(wallet: string, rows: Gathering[]): string[] {
  const sinks = new Set(rows.filter(row => row.wallet === wallet).map(row => row.sink));
  return [...sinks].filter(sink => {
    const same = rows.filter(row => row.sink === sink);
    return same.some(first => {
      const window = same.filter(row => row.second >= first.second && row.second <= first.second + GATHER_SECONDS);
      const wallets = new Set(window.map(row => row.wallet));
      return wallets.has(wallet) && wallets.size >= GATHER_WALLETS;
    });
  });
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
