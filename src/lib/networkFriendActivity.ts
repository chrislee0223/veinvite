/** Who takes part in the running round. Unknown stays unknown: nobody is shown as inactive by mistake. */
export type FriendActivity = { live: boolean; friendsLive: number };

export function withFriendActivity<Child extends { wallet: string; direct: number }>(
  children: Child[],
  data: unknown,
): (Child & Partial<FriendActivity>)[] {
  const friends = (data as { friends?: Record<string, Partial<FriendActivity> | undefined> } | null)?.friends;
  if (!friends || typeof friends !== 'object') return children;
  return children.map((child) => {
    const found = friends[child.wallet.toLowerCase()];
    if (typeof found?.live !== 'boolean') return child;
    const below = Number.isSafeInteger(found.friendsLive) ? Number(found.friendsLive) : 0;
    return { ...child, live: found.live, friendsLive: Math.max(0, Math.min(child.direct, below)) };
  });
}

const MAX_DOTS = 5;
const DOT_GAP = 0.5;
const DOT_REACH = 45;
/** The name stands below or above the picture, so the dots stay beside it. */
const DOT_STEEPEST = 0.62;

export type FriendDot = { key: string; x: number; y: number; live: boolean };

/** A friend's own friends as small dots on the side that faces away from the centre. */
export function friendDots(
  child: { wallet: string; direct: number; friendsLive?: number; x: number; y: number },
  center: { x: number; y: number },
): FriendDot[] {
  const count = Math.min(MAX_DOTS, Math.max(0, child.direct));
  if (count === 0) return [];
  const below = child.friendsLive ?? 0;
  const live = child.direct <= MAX_DOTS ? below : Math.ceil((below / child.direct) * MAX_DOTS);
  const dx = child.x - center.x;
  const side = dx < 0 ? -1 : 1;
  const half = ((count - 1) / 2) * DOT_GAP;
  const limit = Math.max(0, DOT_STEEPEST - half);
  const angle = Math.max(-limit, Math.min(limit, Math.atan2(child.y - center.y, Math.abs(dx))));
  return Array.from({ length: count }, (_, index) => {
    const at = angle + (index * DOT_GAP - half);
    return {
      key: `${child.wallet}:${index}`,
      x: child.x + side * Math.cos(at) * DOT_REACH,
      y: child.y + Math.sin(at) * DOT_REACH,
      live: index < live,
    };
  });
}
