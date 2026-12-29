/**
 * The network hangs on elastic lines: every friend is held by a spring to the person who invited them.
 * Pure arithmetic, no DOM. A body's `hx, hy` is its saved place; `x, y` is where it is drawn now.
 */
export type ElasticBody = {
  key: string;
  parent: ElasticBody | null;
  hx: number;
  hy: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  /** Follows the finger exactly while it is being moved to a new place. */
  fixed: boolean;
};

export type ElasticPull = { key: string; x: number; y: number };

const STEP = 1 / 120;
const MAX_FRAME = 1 / 30;
const MAX_PULL = 190;

export function elasticPhase(key: string): number {
  let sum = 0;
  for (let index = 0; index < key.length; index += 1) sum = (sum * 31 + key.charCodeAt(index)) % 6283;
  return sum / 1000;
}

/** The further it is pulled, the harder it gets, so nobody leaves the picture. */
export function elasticPullPoint(home: { x: number; y: number }, dx: number, dy: number): { x: number; y: number } {
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return { ...home };
  const reach = MAX_PULL * (1 - Math.exp(-distance / MAX_PULL));
  return { x: home.x + (dx / distance) * reach, y: home.y + (dy / distance) * reach };
}

/** Moves everything on by one frame. Returns the liveliness, about 0 when the network is at rest. */
export function stepElastic(
  bodies: ElasticBody[],
  seconds: number,
  frameSeconds: number,
  sway: number,
  pull: ElasticPull | null,
): number {
  let left = Math.min(MAX_FRAME, Math.max(0, frameSeconds));
  while (left > 0) {
    const step = Math.min(STEP, left);
    left -= step;
    const forces = new Map<ElasticBody, { x: number; y: number }>();
    for (const body of bodies) {
      if (pull && pull.key === body.key) {
        const follow = 1 - Math.exp(-step * 38);
        body.x += (pull.x - body.x) * follow;
        body.y += (pull.y - body.y) * follow;
        body.vx = 0;
        body.vy = 0;
      }
      const parent = body.parent;
      const kin = Boolean(parent?.parent);
      let targetX = body.hx;
      let targetY = body.hy;
      if (parent) {
        const restX = body.hx - parent.hx;
        const restY = body.hy - parent.hy;
        const angle = Math.sin(seconds * (kin ? 1.3 : 0.9) + body.phase) * (kin ? 0.12 : 0.04) * sway;
        const stretch = 1 + Math.sin(seconds * 0.7 + body.phase * 2) * 0.025 * sway;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        targetX = parent.x + (restX * cos - restY * sin) * stretch;
        targetY = parent.y + (restX * sin + restY * cos) * stretch;
        // What hangs on somebody pulls back on them, but many friends together must not drag them away.
        const force = forces.get(parent) ?? { x: 0, y: 0 };
        force.x += (body.x - targetX) * 9;
        force.y += (body.y - targetY) * 9;
        forces.set(parent, force);
      }
      if (body.fixed) {
        body.x = body.hx;
        body.y = body.hy;
        body.vx = 0;
        body.vy = 0;
        continue;
      }
      if (pull && pull.key === body.key) continue;
      const stiffness = kin ? 120 : 85;
      const damping = parent ? 5.6 : 7;
      body.vx += ((targetX - body.x) * stiffness - body.vx * damping) * step;
      body.vy += ((targetY - body.y) * stiffness - body.vy * damping) * step;
    }
    for (const body of bodies) {
      if (body.fixed || (pull && pull.key === body.key)) continue;
      const force = forces.get(body);
      if (force) {
        const limit = 2600 / Math.max(2600, Math.hypot(force.x, force.y));
        body.vx += force.x * limit * step;
        body.vy += force.y * limit * step;
      }
      body.x += body.vx * step;
      body.y += body.vy * step;
    }
  }
  let energy = 0;
  for (const body of bodies) {
    energy = Math.max(
      energy,
      Math.abs(body.vx) + Math.abs(body.vy) +
        (body.parent ? Math.abs(body.x - body.parent.x - body.hx + body.parent.hx) + Math.abs(body.y - body.parent.y - body.hy + body.parent.hy)
          : Math.abs(body.x - body.hx) + Math.abs(body.y - body.hy)),
    );
  }
  return energy;
}

/** A line that bends a little against the movement, like a cord. */
export function elasticLinePath(from: ElasticBody, to: ElasticBody): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const across = ((to.vx - from.vx) * -dy + (to.vy - from.vy) * dx) / length;
  const bow = Math.max(-20, Math.min(20, across * -0.05));
  const midX = (from.x + to.x) / 2 - (dy / length) * bow;
  const midY = (from.y + to.y) / 2 + (dx / length) * bow;
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)}, ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}
