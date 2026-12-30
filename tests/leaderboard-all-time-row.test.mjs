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

test('pressing a person opens their network, and the way back leads to the same table', () => {
  assert.match(ranks, /className=\{styles\.who\}[^\n]*e\.stopPropagation\(\);visit\(r\.id\)/u);
  assert.match(ranks, /paid\?\(\)=>setOpen\(open===r\.id\?'':r\.id\):\(\)=>visit\(r\.id\)/u);
  assert.match(ranks, /className=\{styles\.visit\} onClick=\{\(\)=>visit\(r\.id\)\}/u);
  assert.match(ranks, /leaderboardPlace\(\)\?\.view/u);
  const hub = readFileSync('src/components/AppNetworkHub.tsx', 'utf8');
  assert.match(hub, /if \(visitedFromLeaderboard\(publicRootWallet\)\) return returnToLeaderboard\(\);/u);
  const home = readFileSync('src/components/HomeClient.tsx', 'utf8');
  assert.match(home, /addEventListener\(OPEN_LEADERBOARD_EVENT, openLeaderboard\)/u);
});
