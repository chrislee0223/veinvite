import {
  NETWORK_CANVAS_CENTER_X,
  NETWORK_CANVAS_MAX_SCALE,
  NETWORK_CANVAS_MIN_SCALE,
  NETWORK_CANVAS_ROOT_Y,
  clampNetworkCanvas as clamp,
  type NetworkCanvasPoint,
  type NetworkCanvasView,
} from './networkCanvasGeometry.ts';

/**
 * Going into a friend's network and back out without a cut: the friend stays where the fingers hold them and
 * keeps their size on the screen, while everybody around them changes.
 */
const FRIEND_SIZE = 52;
const CENTRE_SIZE = 74;

/** Pictures grow a little slower than the map when it is very close. */
export function networkCloseness(scale: number): number {
  return clamp((scale - 1.45) / (NETWORK_CANVAS_MAX_SCALE - 1.45), 0, 1);
}

const friendOnScreen = (scale: number) => FRIEND_SIZE * scale * (1 - networkCloseness(scale) * 0.32);
const centreOnScreen = (scale: number) => CENTRE_SIZE * scale * (1 - networkCloseness(scale) * 0.38);

function scaleFor(size: number, onScreen: (scale: number) => number): number {
  let low = NETWORK_CANVAS_MIN_SCALE;
  let high = NETWORK_CANVAS_MAX_SCALE;
  for (let turn = 0; turn < 24; turn += 1) {
    const middle = (low + high) / 2;
    if (onScreen(middle) < size) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** The view of the new network in which the same person covers the same place on the screen. */
export function networkDiveView(
  view: NetworkCanvasView,
  direction: 'forward' | 'back',
  friend: NetworkCanvasPoint,
): NetworkCanvasView {
  const centre = { x: NETWORK_CANVAS_CENTER_X, y: NETWORK_CANVAS_ROOT_Y };
  const [from, to] = direction === 'forward' ? [friend, centre] : [centre, friend];
  const scale = direction === 'forward'
    ? scaleFor(friendOnScreen(view.scale), centreOnScreen)
    : scaleFor(centreOnScreen(view.scale), friendOnScreen);
  return {
    x: view.x + from.x * view.scale - to.x * scale,
    y: view.y + from.y * view.scale - to.y * scale,
    scale,
  };
}

/** The view with the friend in the middle of the stage, close enough to step in. */
export function networkApproachView(
  stage: { width: number; height: number },
  friend: NetworkCanvasPoint,
  scale: number,
): NetworkCanvasView {
  return { x: stage.width / 2 - friend.x * scale, y: stage.height / 2 - friend.y * scale, scale };
}

/** 0 far away, 1 at the point where the networks change. Starts gently, so plain zooming hardly fades anything. */
export function networkDiveAmount(scale: number, start: number, end: number): number {
  const way = clamp((scale - start) / (end - start || 1), 0, 1);
  return way * way;
}

/** Where the map really is now, also in the middle of a movement. */
export function networkDrawnView(world: HTMLElement | null, fallback: NetworkCanvasView): NetworkCanvasView {
  const drawn = world ? getComputedStyle(world).transform : '';
  if (!drawn || drawn === 'none') return fallback;
  const matrix = new DOMMatrixReadOnly(drawn);
  return { x: matrix.e, y: matrix.f, scale: matrix.a };
}
