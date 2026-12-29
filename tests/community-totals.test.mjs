import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { communityTotals } from '../src/lib/rewards/communityTotals.ts';

test('totals are shown only when the active number is a part of the whole', () => {
  assert.deepEqual(communityTotals({ joined: 8, active: 1 }), { joined: 8, active: 1 });
  assert.deepEqual(communityTotals({ joined: 0, active: 0, wallet: 'x' }), { joined: 0, active: 0 });
  for (const bad of [null, undefined, {}, { joined: 1, active: 2 }, { joined: -1, active: -1 }, { joined: '8', active: 1 }, { joined: 1.5, active: 1 }])
    assert.equal(communityTotals(bad), undefined);
});

test('every language names both totals', () => {
  const read = (name) => readFileSync(new URL(`../src/lib/i18n/${name}.ts`, import.meta.url), 'utf8');
  const locales = [...read('locales').matchAll(/\{ locale: '([a-z-]+)'/g)].map((m) => m[1]);
  assert.equal(locales.length, 29);
  for (const locale of locales) assert.match(read('leaderboardTotalsCopy'), new RegExp(`^  '?${locale}'?: \\{ joined: '[^']+', active: '[^']+' \\}`, 'm'), locale);
});
