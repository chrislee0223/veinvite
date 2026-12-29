'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';

import {
  elasticLinePath,
  elasticPhase,
  elasticPullPoint,
  stepElastic,
  type ElasticBody,
  type ElasticPull,
} from '@/lib/networkElastic';
import { NETWORK_HOLD_CANCEL_DISTANCE } from '@/lib/networkGestureGeometry';

/** Above this many people the network only moves when it is touched. */
const SWAY_LIMIT = 44;
/** Left alone this long, it comes to rest and costs no battery until the next touch. */
const SWAY_FOR_MS = 60_000;
const SLOW_FRAME_MS = 36;
const SLOW_FRAMES = 40;

type Held = { pointerId: number; key: string; element: HTMLElement; x: number; y: number; pulling: boolean };

/**
 * Lets the drawn network hang on elastic lines. React keeps placing everybody at their saved place; this
 * only shifts what is drawn, so saving, grouping, searching and zooming work as before.
 *
 * Put it inside the element that holds the drawing. Elements say who they are: data-elastic="key" with data-elastic-parent="key" on people (the centre has no
 * parent), and data-elastic-line="key" on the path that leads to them. Nothing moves with reduced motion.
 */
export function ElasticNetwork({ ready, still, scale, cameFrom = null }: {
  ready: boolean;
  still: boolean;
  scale: number;
  /** The friend whose network was just left: everybody unfolds from there instead of from the centre. */
  cameFrom?: string | null;
}) {
  const markRef = useRef<HTMLElement | null>(null);
  const bodies = useRef(new Map<string, ElasticBody>());
  const drawn = useRef<{ body: ElasticBody; element: HTMLElement }[]>([]);
  const lines = useRef<{ body: ElasticBody; element: SVGPathElement }[]>([]);
  const held = useRef<Held | null>(null);
  const pull = useRef<ElasticPull | null>(null);
  const wake = useRef<() => void>(() => {});
  const drawNow = useRef<() => void>(() => {});
  const live = useRef({ ready, still, scale });
  live.current = { ready, still, scale };

  // Runs whenever the network is drawn anew: people, places and lines may all have changed.
  useLayoutEffect(() => {
    const scene = markRef.current?.parentElement;
    if (!scene || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const before = bodies.current;
    const next = new Map<string, ElasticBody>();
    const people = [...scene.querySelectorAll<HTMLElement>('[data-elastic]')];
    drawn.current = people.map((element) => {
      const key = element.dataset.elastic as string;
      const hx = parseFloat(element.style.left);
      const hy = parseFloat(element.style.top);
      const known = before.get(key);
      const body: ElasticBody = known ?? { key, parent: null, hx, hy, x: NaN, y: NaN, vx: 0, vy: 0, phase: elasticPhase(key), fixed: false };
      body.hx = hx;
      body.hy = hy;
      body.parent = null;
      body.fixed = element.classList.contains('dragging');
      next.set(key, body);
      return { body, element };
    });
    for (const { body, element } of drawn.current) {
      body.parent = next.get(element.dataset.elasticParent ?? '') ?? null;
    }
    // The person between two networks is one and the same, so they stay where they are drawn.
    const root = drawn.current.find(({ body }) => !body.parent)?.body;
    const door = root && Number.isNaN(root.x) ? (cameFrom && next.get(root.key + cameFrom)) || root : null;
    if (door && root) {
      const twin = door === root
        ? [...before.values()].find((body) => body.key.endsWith(`>${root.key.slice(0, -1)}`))
        : before.get(`${cameFrom}>`);
      const nearer = door === root ? 1.6 : 0.7;
      door.x = door.hx + (twin ? (twin.x - twin.hx) * nearer : 0);
      door.y = door.hy + (twin ? (twin.y - twin.hy) * nearer : 0);
      if (door !== root) {
        next.forEach((body) => {
          if (body === door || !Number.isNaN(body.x)) return;
          body.x = door.x;
          body.y = door.y;
        });
      }
    }
    // Somebody new springs out from the person who invited them.
    const place = (body: ElasticBody): void => {
      if (!Number.isNaN(body.x)) return;
      if (body.parent) place(body.parent);
      body.x = body.parent ? body.parent.x : body.hx;
      body.y = body.parent ? body.parent.y : body.hy;
    };
    next.forEach(place);
    bodies.current = next;
    lines.current = [...scene.querySelectorAll<SVGPathElement>('[data-elastic-line]')].flatMap((element) => {
      const body = next.get(element.dataset.elasticLine as string);
      return body?.parent ? [{ body, element }] : [];
    });
    if (pull.current && !next.has(pull.current.key)) pull.current = null;
    drawNow.current();
    wake.current();
  });

  useEffect(() => {
    const scene = markRef.current?.parentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!scene || reduced.matches) return;
    let frame = 0;
    let last = 0;
    let slow = 0;
    let swayAllowed = true;
    let swayNow = 0;
    let skipped = false;
    let touchedAt = performance.now();

    const draw = () => {
      for (const { body, element } of drawn.current) {
        element.style.translate = `${(body.x - body.hx).toFixed(2)}px ${(body.y - body.hy).toFixed(2)}px`;
      }
      for (const { body, element } of lines.current) {
        const parent = body.parent as ElasticBody;
        element.setAttribute('d', elasticLinePath(parent, body));
        // Pulled long it gets faint, like a rubber band.
        const rest = Math.hypot(body.hx - parent.hx, body.hy - parent.hy);
        const long = Math.max(1, Math.hypot(body.x - parent.x, body.y - parent.y));
        element.style.strokeOpacity = rest * 1.12 < long ? String(Math.max(0.55, (rest * 1.12) / long)) : '';
      }
    };
    drawNow.current = draw;
    const run = (now: number) => {
      frame = 0;
      const delta = last ? now - last : 16;
      const { ready: isReady, still: isStill } = live.current;
      const list = [...bodies.current.values()];
      const sways = swayAllowed && now - touchedAt < SWAY_FOR_MS && !isStill && list.length > 1 && list.length <= SWAY_LIMIT;
      swayNow += ((sways ? 1 : 0) - swayNow) * Math.min(1, delta / 600);
      if (!isReady) return;
      const energy = stepElastic(list, now / 1000, delta / 1000, swayNow, pull.current);
      last = now;
      // A gentle sway needs only half the pictures; a bounce gets them all.
      skipped = energy < 70 && !pull.current && !skipped;
      if (!skipped) draw();
      if (delta > SLOW_FRAME_MS && delta < 400) slow += 1;
      else slow = Math.max(0, slow - 0.25);
      if (slow > SLOW_FRAMES) swayAllowed = false;
      if (sways || pull.current || swayNow > 0.01 || energy > 0.4) frame = requestAnimationFrame(run);
      else {
        for (const body of list) {
          body.x = body.hx;
          body.y = body.hy;
          body.vx = 0;
          body.vy = 0;
        }
        draw();
        last = 0;
      }
    };
    const start = () => {
      if (!frame && !document.hidden) frame = requestAnimationFrame(run);
    };
    wake.current = start;
    start();

    const release = () => {
      held.current = null;
      pull.current = null;
      start();
    };
    let swallowClick = false;
    const pointers = new Set<number>();
    const down = (event: PointerEvent) => {
      pointers.add(event.pointerId);
      touchedAt = performance.now();
      start();
      swallowClick = false;
      if (pointers.size > 1) return release();
      const element = (event.target as Element).closest<HTMLElement>('[data-elastic]');
      if (!element || live.current.still || (event.pointerType === 'mouse' && event.button !== 0)) return;
      held.current = { pointerId: event.pointerId, key: element.dataset.elastic as string, element, x: event.clientX, y: event.clientY, pulling: false };
    };
    const move = (event: PointerEvent) => {
      const hold = held.current;
      if (!hold || hold.pointerId !== event.pointerId) return;
      // Held long enough: from here on the friend is being moved to a new place.
      if (/\b(dragging|dragGhostSource)\b/.test(hold.element.className)) return release();
      const dx = event.clientX - hold.x;
      const dy = event.clientY - hold.y;
      if (!hold.pulling && Math.hypot(dx, dy) <= NETWORK_HOLD_CANCEL_DISTANCE) return;
      const body = bodies.current.get(hold.key);
      if (!body) return release();
      hold.pulling = true;
      swallowClick = true;
      const { scale: zoom } = live.current;
      pull.current = { key: hold.key, ...elasticPullPoint({ x: body.hx, y: body.hy }, dx / zoom, dy / zoom) };
      start();
    };
    const up = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (held.current?.pointerId === event.pointerId) release();
    };
    const click = (event: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.stopPropagation();
      event.preventDefault();
    };
    scene.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    scene.addEventListener('click', click, true);
    document.addEventListener('visibilitychange', start);
    return () => {
      cancelAnimationFrame(frame);
      frame = 0;
      wake.current = () => {};
      drawNow.current = () => {};
      scene.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      scene.removeEventListener('click', click, true);
      document.removeEventListener('visibilitychange', start);
    };
  }, [ready]);

  return <span ref={markRef} hidden />;
}
