import assert from 'node:assert/strict';
import test from 'node:test';
import { elasticPullPoint, stepElastic } from '../src/lib/networkElastic.ts';
import { friendDots, withFriendActivity } from '../src/lib/networkFriendActivity.ts';
import { networkCanvasChildPoint, networkCanvasInviteSlotPoint, NETWORK_CANVAS_CENTER_X as X, NETWORK_CANVAS_ROOT_Y as Y } from '../src/lib/networkCanvasGeometry.ts';

import { networkDiveView } from '../src/lib/networkDive.ts';

const body = (key, parent, hx, hy) => ({ key, parent, hx, hy, x: hx, y: hy, vx: 0, vy: 0, phase: 1, fixed: false });
const run = (bodies, seconds, sway, pull) => {
  let energy = 0;
  for (let at = 0; at < seconds; at += 1 / 60) energy = stepElastic(bodies, at, 1 / 60, sway, pull);
  return energy;
};

test('a pulled friend drags the others along a little and everything springs back', () => {
  const me = body('me', null, 0, 0), a = body('a', me, 0, -160), b = body('b', me, 120, 40), far = body('far', a, 40, -190);
  const all = [me, a, b, far];
  run(all, 1, 0, { key: 'a', x: 120, y: -200 });
  assert.ok(Math.abs(a.x - 120) < 1 && me.x > 2 && far.x > 100);
  assert.ok(run(all, 4, 0, null) < 0.5);
  for (const one of all) assert.ok(Math.hypot(one.x - one.hx, one.y - one.hy) < 0.5, one.key);
});

test('even a hundred friends never make the network unstable or tear it apart', () => {
  const me = body('me', null, 0, 0);
  const all = [me, ...Array.from({ length: 100 }, (_, i) => body(String(i), me, Math.cos(i) * 400, Math.sin(i) * 400))];
  for (const one of all) { one.x = 0; one.y = 0; }
  for (let i = 0; i < 600; i += 1) {
    stepElastic(all, i / 60, 1 / 30, 1, i < 100 ? { key: '3', x: 500, y: 500 } : null);
    for (const one of all) assert.ok(Number.isFinite(one.x) && Math.hypot(one.x, one.y) < 1200);
  }
  assert.ok(run(all, 6, 0, null) < 1);
});

test('a pull gets harder the farther it goes', () => {
  assert.deepEqual(elasticPullPoint({ x: 5, y: 5 }, 0, 0), { x: 5, y: 5 });
  assert.ok(elasticPullPoint({ x: 0, y: 0 }, 5000, 0).x <= 190);
});

test('unknown activity stays unknown and numbers never pass the friends there are', () => {
  const children = [{ wallet: '0xAB', direct: 2 }, { wallet: '0xcd', direct: 0 }];
  assert.equal(withFriendActivity(children, null), children);
  assert.deepEqual(withFriendActivity(children, { friends: { '0xab': { live: true, friendsLive: 9 } } }),
    [{ wallet: '0xAB', direct: 2, live: true, friendsLive: 2 }, { wallet: '0xcd', direct: 0 }]);
});

test('dots stay beside the friend, clear of the name, and at most five', () => {
  for (const [x, y] of [[0, -160], [120, 40], [-120, 40], [60, 150], [-90, -100]]) {
    const dots = friendDots({ wallet: 'w', direct: 12, friendsLive: 1, x, y }, { x: 0, y: 0 });
    assert.equal(dots.length, 5);
    assert.equal(dots.filter((dot) => dot.live).length, 1);
    for (const dot of dots) assert.ok(Math.abs(dot.x - x) > 20 && Math.abs(dot.x) > Math.abs(x));
  }
  assert.deepEqual(friendDots({ wallet: 'w', direct: 0, x: 1, y: 1 }, { x: 0, y: 0 }), []);
});

test('friends and seats never stand on each other', () => {
  for (const compact of [true, false]) {
    const points = [{ x: X, y: Y }, networkCanvasInviteSlotPoint(0), networkCanvasInviteSlotPoint(1),
      ...Array.from({ length: 120 }, (_, i) => networkCanvasChildPoint('0x' + String(i).padStart(40, '7'), i, compact))];
    points.forEach((a, i) => points.slice(0, i).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 60, `${i} ${compact}`)));
  }
});

test('going into a friend and back out keeps the same person on the same place of the screen', () => {
  const friend = { x: X + 90, y: Y - 120 };
  const before = { x: -700, y: -90, scale: 1.85 };
  const inside = networkDiveView(before, 'forward', friend);
  assert.ok(Math.abs(inside.x + X * inside.scale - (before.x + friend.x * before.scale)) < 1e-6);
  assert.ok(Math.abs(inside.y + Y * inside.scale - (before.y + friend.y * before.scale)) < 1e-6);
  assert.ok(inside.scale > 1.05 && inside.scale < 1.25);
  const back = networkDiveView(inside, 'back', friend);
  for (const part of ['x', 'y', 'scale']) assert.ok(Math.abs(back[part] - before[part]) < 0.01, part);
});
