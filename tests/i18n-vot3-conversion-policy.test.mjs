import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const policySource = read('src/lib/i18n/inviteeConversionPolicyPolish.ts');
const guidePolicySource = read('src/lib/i18n/guideVot3PolicyPolish.ts');
const localesSource = read('src/lib/i18n/locales.ts');
const providersSource = read('src/lib/i18n/runtimePatches.ts');
const greekFinalSource = read('src/lib/i18n/greekFinalPolish.ts');

test('conversion and allocation-vote copy matches the final mission policy in every locale', () => {
  const supported = [
    ...localesSource.matchAll(/locale:\s*'([^']+)'/g),
  ].map((match) => match[1]);

  const patched = [
    ...policySource.matchAll(/^  (?:'([^']+)'|([a-z]+)):\s*\{/gm),
  ].map((match) => match[1] ?? match[2]);

  assert.deepEqual(
    [...new Set(patched)].sort(),
    [...new Set(supported)].sort(),
  );

  assert.match(
    policySource,
    /conversionMission: 'B3TR → VOT3 1회 전환'/,
  );
  assert.match(
    policySource,
    /conversionMissionDescription: 'B3TR을 VOT3로 1회 전환하세요\. 투표하려면 1 VOT3 이상 필요해요\.'/,
  );
  assert.match(
    policySource,
    /conversionMissionDescription: 'Convert B3TR to VOT3 once\. Voting needs at least 1 VOT3\.'/,
  );
  assert.match(
    policySource,
    /voteMission: '보상 배분 투표 1회 참여'/,
  );
  assert.match(
    policySource,
    /voteMissionDescription: '새로 바꾼 VOT3는 다음 라운드부터 투표에 쓸 수 있어요\. 1회 투표하면 완료돼요\.'/,
  );
  assert.match(
    policySource,
    /voteMissionDescription: 'Newly converted VOT3 can be used to vote from the next round\. Vote once to complete this mission\.'/,
  );

  assert.doesNotMatch(policySource, /at least 1 B3TR/i);
  assert.doesNotMatch(policySource, /최소\s*1\s*B3TR/);
  assert.doesNotMatch(policySource, /전환을 완료한 뒤/);
  assert.doesNotMatch(policySource, /after the qualifying B3TR/i);
  assert.doesNotMatch(policySource, /1000000000000000000/);
});

test('every locale names the 1 VOT3 that voting needs and promises no amount', () => {
  const descriptions = [...policySource.matchAll(/conversionMissionDescription: '([^']+)'/g)];
  assert.equal(descriptions.length, 29);
  for (const [, text] of descriptions) assert.match(text, /1 VOT3/u);
});

test('the mission policy patch is loaded after shared and mission copy hardening', () => {
  const hardeningIndex = providersSource.indexOf(
    "import '@/lib/i18n/copyHardening';",
  );
  const missionPolishIndex = providersSource.indexOf(
    "import '@/lib/i18n/inviteeMissionCopyPolish';",
  );
  const policyIndex = providersSource.indexOf(
    "import '@/lib/i18n/inviteeConversionPolicyPolish';",
  );

  assert.ok(hardeningIndex >= 0);
  assert.ok(missionPolishIndex > hardeningIndex);
  assert.ok(policyIndex > missionPolishIndex);
});

test('the inviter guide reuses the finalized localized invitee mission policy', () => {
  const guideFinalIndex = providersSource.indexOf(
    "import '@/lib/i18n/guideCopyFinalHardening';",
  );
  const guidePolicyIndex = providersSource.indexOf(
    "import '@/lib/i18n/guideVot3PolicyPolish';",
  );

  assert.ok(guideFinalIndex >= 0);
  assert.ok(guidePolicyIndex > guideFinalIndex);
  assert.match(guidePolicySource, /inviteeMission\.conversionMissionDescription/);
  assert.match(guidePolicySource, /inviteeMission\.voteMissionDescription/);
  assert.match(guidePolicySource, /inviteeMission\.appMission/);
  assert.doesNotMatch(guidePolicySource, /at least 1 B3TR/i);
  assert.doesNotMatch(guidePolicySource, /최소\s*1\s*B3TR/);
  assert.doesNotMatch(guidePolicySource, /1000000000000000000/);
});


test('late Greek product polish cannot restore the retired 1 B3TR minimum', () => {
  const conversionPolicyIndex = providersSource.indexOf(
    "import '@/lib/i18n/inviteeConversionPolicyPolish';",
  );
  const greekFinalIndex = providersSource.indexOf(
    "import '@/lib/i18n/greekFinalPolish';",
  );

  assert.ok(conversionPolicyIndex >= 0 && greekFinalIndex > conversionPolicyIndex);
  assert.doesNotMatch(
    greekFinalSource,
    /(?:conversionMissionDescription|voteMissionDescription)\s*:/,
    'Greek final copy must inherit the shared conversion and voting mission policy',
  );
  assert.match(
    policySource,
    /voteMission: 'Πάρε μέρος μία φορά στο Allocation Voting'/,
  );
  assert.doesNotMatch(policySource, /Συμμετείχε μία φορά/);
  assert.match(
    policySource,
    /el: \{ conversionMission: '[^']+'[,]? conversionMissionDescription: '[^']*τουλάχιστον 1 VOT3/,
  );
});
