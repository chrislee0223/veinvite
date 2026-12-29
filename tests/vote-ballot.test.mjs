import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ABIFunction } from '@vechain/sdk-core';

import { buildVoteClause } from '../src/lib/vebetter/voteClause.ts';

const read = (path) => readFileSync(path, 'utf8');
const server = read('src/lib/vebetter/ballot.ts');
const route = read('src/app/api/invites/mine/ballot/route.ts');
const ballot = read('src/components/game/VoteBallot.tsx');
const screen = read('src/components/game/MissionScreen.tsx');
const copy = read('src/lib/i18n/game/voteCopy.ts');

const id = (digit) => `0x${digit.repeat(64)}`;
const to = '0x89A00Bb0947a30FF95BEeF77a66AEdE3842Fe5B7';

test('the vote is encoded as VeBetterDAO reads it and split evenly', () => {
  const castVote = new ABIFunction({
    type: 'function', name: 'castVote', stateMutability: 'nonpayable', outputs: [],
    inputs: [{ name: 'roundId', type: 'uint256' }, { name: 'appIds', type: 'bytes32[]' }, { name: 'voteWeights', type: 'uint256[]' }],
  });
  for (const [appIds, weights] of [
    [[id('a')], [10n]],
    [[id('a'), id('b'), id('c')], [3n, 3n, 3n]],
  ]) {
    const clause = buildVoteClause({ to, roundId: 131, appIds, powerWei: '10' });
    assert.equal(clause.to, to);
    assert.equal(clause.value, '0x0');
    assert.equal(clause.data, castVote.encodeData([131n, appIds, weights]).toString());
  }
});

test('an empty, repeated, too long or powerless vote is never built', () => {
  const build = (appIds, powerWei = '100') => () => buildVoteClause({ to, roundId: 131, appIds, powerWei });
  assert.throws(build([]));
  assert.throws(build([id('a'), id('A')]));
  assert.throws(build(Array.from({ length: 16 }, (_, index) => `0x${String(index).padStart(64, '0')}`)));
  assert.throws(build(['0x12']));
  assert.throws(build([id('a'), id('b')], '1'));
});

test('only a wallet whose vote the contract accepts gets a ballot', () => {
  assert.match(route, /requireWalletSession\(\{ request, expectedWallet: wallet \}\)/u);
  assert.match(server, /simulateTransaction\(/u);
  assert.match(server, /if \(!trial \|\| trial\.reverted\) return null/u);
  assert.doesNotMatch(server + route, /sybil|supabase/iu);
});

test('VeInvite is ticked only for a wallet without its own saved choice, and every app can be chosen', () => {
  assert.match(server, /chosen: hasOwn && \(preferences\[0\] as readonly string\[\]\)\.length === 0 \? \[own\] : \[\]/u);
  assert.match(ballot, /shown\.map\(/u);
  assert.match(ballot, /onChange=\{\(\) => toggle\(id\)\}/u);
  // The mission is about voting, whatever the app: nothing here may look at which one was chosen.
  assert.doesNotMatch(read('src/lib/vebetter/vote.ts'), /VEINVITE_APP_ID/u);
});

test('without a ballot the vote step still leads to the official page', () => {
  assert.match(ballot, /setState\(\(known\) => ballot === null/u);
  assert.match(screen, /ballot && ballot !== 'loading' \?/u);
  assert.match(screen, /href=\{links\.vote\} onClick=\{\(\) => onOpen\('governance_vote'\)\}/u);
});

test('all 29 languages name the app or the number of apps', () => {
  const rows = [...copy.matchAll(/^ {2}'?([a-z-]+)'?: \[.*\{app\}.*\{n\}.*\],$/gmu)].map((match) => match[1]);
  assert.equal(new Set(rows).size, 29);
});
