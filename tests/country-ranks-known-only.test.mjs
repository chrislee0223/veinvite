import assert from 'node:assert/strict';
import test from 'node:test';
import { rankKnownCountries, readCountryRanks } from '../src/lib/rewards/countryRanks.ts';

const row = (id, active, invited, rank = 0) => ({ id, active, invited, rank });

test('people without a known country take no place and the places close up', () => {
  const rows = [row('Unknown', 4, 2, 1), row('KR', 3, 0, 2), row('AT', 0, 1, 3), row('KH', 0, 1, 3)];
  assert.deepEqual(rankKnownCountries(rows, 'active').map((r) => [r.id, r.rank]), [['KR', 1], ['AT', 2], ['KH', 2]]);
  assert.deepEqual(rankKnownCountries([row('AT', 0, 1), row('Unknown', 4, 1), row('KR', 3, 0)], 'invited')
    .map((r) => [r.id, r.rank]), [['AT', 1], ['KR', 2]]);
});

test('countries without active friends are ordered by new users and share a place only when both are equal', () => {
  const rows = [row('NG', 0, 1), row('PK', 0, 1), row('RO', 0, 4), row('TR', 2, 1), row('KR', 2, 3)];
  assert.deepEqual(rankKnownCountries(rows, 'active').map((r) => [r.id, r.rank]),
    [['KR', 1], ['TR', 2], ['RO', 3], ['NG', 4], ['PK', 4]]);
  assert.deepEqual(rankKnownCountries(rows, 'invited').map((r) => [r.id, r.rank]),
    [['RO', 1], ['KR', 2], ['TR', 3], ['NG', 4], ['PK', 4]]);
});

test('pages stay complete when the unknown row stood on an earlier page', async () => {
  const codes = Array.from({ length: 40 }, (_, i) => 'A' + String.fromCharCode(65 + (i % 26))).map((c, i) => i < 26 ? c : 'B' + c[1]);
  const all = [row('Unknown', 99, 0, 1), ...codes.map((id, i) => row(id, 90 - i, 0, i + 2))];
  const read = async (page) => ({ data: { round: 131, rows: all.slice(page * 25, page * 25 + 26) }, error: null });
  const one = await readCountryRanks(read, 'active', 0);
  const two = await readCountryRanks(read, 'active', 1);
  assert.equal(one.rows.length, 26);
  assert.equal(one.rows[0].rank, 1);
  assert.deepEqual([...one.rows.slice(0, 25), ...two.rows].map((r) => r.id), codes);
});

test('a failed or changed round never shows a half table', async () => {
  assert.equal(await readCountryRanks(async () => ({ data: null, error: new Error('x') }), 'active', 0), null);
  const many = Array.from({ length: 26 }, () => row('KR', 1, 0));
  assert.equal(await readCountryRanks(async (p) => ({ data: { round: 131 + p, rows: many }, error: null }), 'active', 0), null);
});
