import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const ranks = readFileSync('src/components/PreviewRanks.tsx', 'utf8');

test('the all-time table shows one amount and opens where it came from under the pressed row', () => {
  assert.match(ranks, /const parts=\{onboarding:t\.colOnboarding,activity:t\.colActive,leader:t\.colLeader\};/u);
  assert.match(ranks, /\{paid&&head\('total',t\.colTotal\+' \(B3TR\)'\)\}/u);
  assert.match(ranks, /aria-expanded=\{open===r\.id\}/u);
  // Every amount in the opened part says B3TR, so that it is not read as a number of friends.
  assert.match(ranks, /amount\(r\[k\]\)\}\{r\[k\]!=='0'&&<small> B3TR<\/small>\}/u);
});

test('pressing the wallet still opens the explorer, not the row', () => {
  assert.match(ranks, /if\(!\(e\.target as Element\)\.closest\('a'\)\) setOpen/u);
});
