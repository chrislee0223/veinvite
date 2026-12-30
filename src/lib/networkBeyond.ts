import { NETWORK_CANVAS_MIN_SCALE } from './networkCanvasGeometry.ts';

/** Half the drawing's side: nothing drawn reaches farther from the person than this. */
export const NETWORK_BEYOND_CENTER = 120;
const FIRST = { distance: 64, radius: 10, spread: 28 };
const SECOND = { distance: 36, radius: 5, spread: 24 };
/** The circle of the person or seat the places belong to. */
const OWN_RADIUS = 29;
/** With more friends than this the dashed places would only crowd the picture. */
const FEW_FRIENDS = 3;

type Point = { x: number; y: number };

const step = (from: Point, distance: number, angle: number): Point => ({
  x: from.x + Math.cos(angle) * distance,
  y: from.y + Math.sin(angle) * distance,
});
const round = (value: number) => Math.round(value * 10) / 10;

/** Outwards; a friend at the side leans up, because their name stands below them. */
function direction(out: Point): number {
  if (out.y > 90) return Math.atan2(out.y, out.x);
  return Math.atan2(Math.min(out.y, -0.9 * Math.abs(out.x)), out.x);
}

export function networkBeyond(out: Point) {
  const center = { x: NETWORK_BEYOND_CENTER, y: NETWORK_BEYOND_CENTER };
  const main = direction(out);
  const lines: { d: string; step: 1 | 2 }[] = [];
  const seats: { x: number; y: number; r: number; step: 1 | 2 }[] = [];
  const add = (from: Point, gap: number, angle: number, form: typeof FIRST, level: 1 | 2) => {
    const start = step(from, gap, angle);
    const end = step(from, form.distance - form.radius, angle);
    const seat = step(from, form.distance, angle);
    lines.push({ d: `M${round(start.x)} ${round(start.y)}L${round(end.x)} ${round(end.y)}`, step: level });
    seats.push({ x: round(seat.x), y: round(seat.y), r: form.radius, step: level });
    return seat;
  };
  for (const side of [-1, 1]) {
    const angle = main + (side * FIRST.spread * Math.PI) / 180;
    const friend = add(center, OWN_RADIUS, angle, FIRST, 1);
    for (const turn of [-1, 1]) add(friend, FIRST.radius, angle + (turn * SECOND.spread * Math.PI) / 180, SECOND, 2);
  }
  return { lines, seats };
}

/** One's own network while nobody in it has invited anybody: there is nothing to see beyond the first step. */
export function showsNetworkBeyond(data: { focusWallet: string; rootWallet: string; summary: { direct: number; network: number } }): boolean {
  return data.focusWallet.toLowerCase() === data.rootWallet.toLowerCase()
    && data.summary.network <= data.summary.direct && data.summary.direct <= FEW_FRIENDS;
}

/** What the camera must keep in view: how far the places reach, less the room it leaves round people anyway. */
export function networkBeyondReach(center: Point, place: Point): Point {
  return step(place, 44, direction({ x: place.x - center.x, y: place.y - center.y }));
}

/** The tools stand over the top edge, so everything is fitted into the room below them. */
const TOOLS_HEIGHT = 60;
/** Room round the outermost points, for people, names and the last places. */
const MARGIN = { x: 170, y: 148 };

export function networkBeyondView(stage: { width: number; height: number }, points: Point[]) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const room = stage.height - TOOLS_HEIGHT;
  const scale = Math.max(NETWORK_CANVAS_MIN_SCALE, Math.min(1, stage.width / (right - left + MARGIN.x), room / (bottom - top + MARGIN.y)));
  return {
    x: stage.width / 2 - ((left + right) / 2) * scale,
    y: TOOLS_HEIGHT - 6 + room / 2 - ((top + bottom) / 2) * scale,
    scale,
  };
}
