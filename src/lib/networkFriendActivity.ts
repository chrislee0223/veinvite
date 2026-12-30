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

/** Half the side of the square the ring is drawn in, the same scale as the 52 px picture in its middle. */
export const NETWORK_TEAM_CENTER = 58;
export const NETWORK_TEAM_DOT = 5.4;
const RINGS = [{ radius: 36, places: 18 }, { radius: 49, places: 25 }];
const PLACES = RINGS.reduce((sum, ring) => sum + ring.places, 0);

export type TeamDot = { key: string; x: number; y: number; live: boolean };

/**
 * One dot for everybody this person invited, on the side that faces away from the centre first. The active
 * ones stand together, so that their share is seen without counting. Beyond the last place the share stays true.
 */
export function networkTeam(direct: number, live: number, out: number): { rings: number[]; dots: TeamDot[] } {
  const count = Math.min(PLACES, Math.max(0, direct));
  const active = direct <= PLACES ? live : Math.round((live / direct) * PLACES);
  const dots: TeamDot[] = [];
  const rings: number[] = [];
  for (const { radius, places } of RINGS) {
    const here = Math.min(places, count - dots.length);
    if (here <= 0) break;
    rings.push(radius);
    const step = (NETWORK_TEAM_DOT * 2 + 1.2) / radius;
    for (let index = 0; index < here; index += 1) {
      const at = out + (index - (here - 1) / 2) * step;
      dots.push({
        key: `${radius}:${index}`,
        x: NETWORK_TEAM_CENTER + Math.cos(at) * radius,
        y: NETWORK_TEAM_CENTER + Math.sin(at) * radius,
        live: dots.length < active,
      });
    }
  }
  return { rings, dots };
}
