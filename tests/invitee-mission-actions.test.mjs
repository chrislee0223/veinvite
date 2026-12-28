import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  new URL('../src/components/InviteeClient.tsx', import.meta.url),
  'utf8',
);
const missionScreen = readFileSync(
  new URL('../src/components/game/MissionScreen.tsx', import.meta.url),
  'utf8',
);

test('any-positive VOT3 policy is reflected in invitee demo progress', () => {
  assert.match(
    source,
    /vot3MinimumAmountWei:\s*'1'/,
  );
  assert.doesNotMatch(
    source,
    /vot3MinimumAmountWei:\s*'1000000000000000000'/,
  );
});

test('unlocked allocation vote mission links to the official VeBetterDAO page', () => {
  assert.match(
    source,
    /const VEBETTER_ALLOCATION_VOTING_URL\s*=\s*\n?\s*'https:\/\/governance\.vebetterdao\.org\/allocations';/,
  );
  assert.match(
    source,
    /vote: !voteDone && voteUnlocked \? VEBETTER_ALLOCATION_VOTING_URL : undefined,/,
  );

  const voteUnlockedIndex = source.indexOf(
    'const voteUnlocked = conversionDone || voteDone;',
  );
  const actionIndex = source.indexOf(
    'vote: !voteDone && voteUnlocked ? VEBETTER_ALLOCATION_VOTING_URL : undefined,',
  );

  assert.ok(voteUnlockedIndex >= 0);
  assert.ok(actionIndex > voteUnlockedIndex);
});

test('allocation vote action uses the same button as the dApp action', () => {
  assert.match(
    source,
    /apps: appsDone \? undefined : VEBETTER_APPS_URL,/,
  );
  assert.match(missionScreen, /<a className="gx-btn" href=\{links\.apps\}/);
  assert.match(missionScreen, /<a className=\{needsActivity \? 'gx-btn quiet' : 'gx-btn'\} href=\{links\.vote\}/);
});

test('transient first mission read can retry on the same invite without repeating claim', () => {
  assert.match(source, /const \[initialReadFailed, setInitialReadFailed\] = useState\(false\)/);
  assert.match(
    source,
    /loadInviteProgress\('read'\)[\s\S]*?\.catch\(\(error: unknown\) => \{[\s\S]*?setInitialReadFailed\(true\)/,
  );
  assert.match(
    source,
    /initialReadFailed && errorCode === 'eligibility'[\s\S]*?onClick=\{\(\) => window\.location\.reload\(\)\}/,
  );
  assert.match(source, /status === 404 \|\| status === 410[\s\S]*?'invalidLink'/);
  assert.match(source, /method: mode === 'sync' \? 'POST' : 'GET'/);
});
