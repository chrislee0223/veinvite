import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ABIFunction } from '@vechain/sdk-core';

import { buildAutoVoteToggleClause, buildPreferencesClause, buildVoteClause } from '../src/lib/vebetter/voteClause.ts';

const read = (path) => readFileSync(path, 'utf8');
const server = read('src/lib/vebetter/ballot.ts');
const route = read('src/app/api/invites/mine/ballot/route.ts');
const ballot = read('src/components/game/VoteBallot.tsx');
const picker = read('src/components/game/AppPicker.tsx');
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
  assert.match(picker, /shown\.map\(/u);
  assert.match(picker, /onChange=\{\(\) => toggle\(id\)\}/u);
  // The mission is about voting, whatever the app: nothing here may look at which one was chosen.
  assert.doesNotMatch(read('src/lib/vebetter/vote.ts'), /VEINVITE_APP_ID/u);
});

test('without a ballot the vote step still leads to the official page', () => {
  // The preservation rule is now scoped to an active wallet transaction.
  assert.match(ballot, /ballot: ballotAfterRead\(/u);
  assert.match(screen, /ballotOnScreen\(availableBallot, heldBallot\)/u);
  assert.match(screen, /ballot && ballot !== 'loading' \?/u);
  assert.match(screen, /href=\{links\.vote\} onClick=\{\(\) => onOpen\('governance_vote'\)\}/u);
});

test('all 29 languages name the app or the number of apps', () => {
  const rows = [...copy.matchAll(/^ {2}'?([a-z-]+)'?: \[.*\{app\}.*\{n\}.*\],$/gmu)].map((match) => match[1]);
  assert.equal(new Set(rows).size, 29);
});

test('automatic voting is encoded as the contract reads it', () => {
  const fn = (name, type) => new ABIFunction({
    type: 'function', name, stateMutability: 'nonpayable', outputs: [], inputs: [{ name: 'value', type }],
  });
  assert.equal(
    buildPreferencesClause(to, [id('a'), id('b')]).data,
    fn('setUserVotingPreferences', 'bytes32[]').encodeData([[id('a'), id('b')]]).toString(),
  );
  assert.equal(
    buildAutoVoteToggleClause(to, to).data.toLowerCase(),
    fn('toggleAutoVoting', 'address').encodeData([to]).toString().toLowerCase(),
  );
});

test('automatic voting is offered only when it can start, and names its fee first under the details', () => {
  const autoServer = read('src/lib/vebetter/autoVote.ts');
  const auto = read('src/components/game/AutoVote.tsx');
  assert.match(read('src/app/api/auto-vote/route.ts'), /requireWalletSession\(\{ request, expectedWallet: wallet \}\)/u);
  assert.match(autoServer, /if \(trial\.length !== 2 \|\| trial\.some\(\(\{ reverted \}\) => reverted\)\) return null/u);
  assert.match(autoServer, /getRelayerFeePercentage\(\)/u);
  const sheet = auto.slice(auto.indexOf('function AutoVoteSheet'));
  const notes = sheet.slice(sheet.indexOf('{t.details}'));
  assert.ok(sheet.includes('{t.details}'));
  assert.match(notes, /<ul>\s*<li>\{t\.fee\(autoVote\.feePercent\)\}<\/li>/u);
  assert.ok(notes.includes('{t.noManual}') && notes.includes('{t.inactive}') && notes.includes('{t.anyTime}'));
  assert.match(sheet, /open=\{enabled \|\| undefined\}/u);
  assert.match(auto, /if \(!wallet \|\| !autoVote \|\| autoVote\.enabled \|\| declined\) return null/u);
  const rows = [...read('src/lib/i18n/game/autoVoteCopy.ts').matchAll(/^ {2}'?([a-z-]+)'?: \[.*\{n\}.*\],$/gmu)];
  assert.equal(new Set(rows.map((match) => match[1])).size, 29);
});
