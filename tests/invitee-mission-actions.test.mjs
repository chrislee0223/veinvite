import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  new URL('../src/components/InviteeClient.tsx', import.meta.url),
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
    /actionHref=\{!voteDone && voteUnlocked \? VEBETTER_ALLOCATION_VOTING_URL : undefined\}/,
  );

  const voteUnlockedIndex = source.indexOf(
    'const voteUnlocked = conversionDone || voteDone;',
  );
  const actionIndex = source.indexOf(
    'actionHref={!voteDone && voteUnlocked ? VEBETTER_ALLOCATION_VOTING_URL : undefined}',
  );

  assert.ok(voteUnlockedIndex >= 0);
  assert.ok(actionIndex > voteUnlockedIndex);
});

test('allocation vote action uses the same mission status link pattern as the dApp action', () => {
  assert.match(
    source,
    /actionHref=\{appsDone \? undefined : VEBETTER_APPS_URL\}/,
  );
  assert.match(
    source,
    /if \(href\) \{[\s\S]*?<a[\s\S]*?href=\{href\}[\s\S]*?<span aria-hidden="true">↗<\/span>/,
  );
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

test('conversion links to the official dashboard only while unlocked and incomplete', () => {
  assert.match(source, /const VEBETTER_CONVERSION_URL = 'https:\/\/governance\.vebetterdao\.org\/';/);
  assert.match(source, /const conversionUnlocked = firstAppDone \|\| conversionDone;/);
  assert.match(source, /actionHref=\{!conversionDone && conversionUnlocked \? VEBETTER_CONVERSION_URL : undefined\}/);
  assert.match(source, /referrerPolicy="no-referrer"/);
});
