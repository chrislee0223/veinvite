import assert from 'node:assert/strict';
import test from 'node:test';
import { elasticPullPoint, stepElastic } from '../src/lib/networkElastic.ts';
import { NETWORK_TEAM_CENTER, NETWORK_TEAM_DOT, networkTeam, withFriendActivity } from '../src/lib/networkFriendActivity.ts';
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

test('everybody invited is one dot on the ring, clear of the picture and of each other', () => {
  assert.deepEqual(networkTeam(0, 0, 0), { rings: [], dots: [] });
  for (const [direct, live, dots, active] of [[1, 1, 1, 1], [9, 7, 9, 7], [18, 0, 18, 0], [30, 12, 30, 12], [86, 43, 43, 22]]) {
    const team = networkTeam(direct, live, -1.2);
    assert.equal(team.dots.length, dots);
    assert.equal(team.dots.filter((dot) => dot.live).length, active);
    assert.equal(team.rings.length, dots > 18 ? 2 : 1);
    for (const [index, dot] of team.dots.entries()) {
      assert.ok(Math.hypot(dot.x - NETWORK_TEAM_CENTER, dot.y - NETWORK_TEAM_CENTER) > 26 + NETWORK_TEAM_DOT);
      for (const other of team.dots.slice(index + 1)) {
        assert.ok(Math.hypot(dot.x - other.x, dot.y - other.y) > NETWORK_TEAM_DOT * 2);
      }
    }
  }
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
