import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('the five-level round has its own entry wording in all 29 languages', async () => {
  const copy = await source('src/lib/i18n/newUsersOnlyCopy.ts');
  const rows = [...copy.matchAll(/^ {2}'?([a-z-]+)'?: \{ reassurance: '([^']+)', reason: '([^']+)' \},$/gmu)];
  assert.equal(new Set(rows.map(([, locale]) => locale)).size, 29);
  for (const [, locale, reassurance, reason] of rows) {
    assert.match(reassurance, /VeBetterDAO/u, locale);
    assert.match(reason, /VeBetterDAO/u, locale);
  }
});

test('the old wording stays until the new round rewards are on', async () => {
  for (const path of ['src/app/r/[key]/page.tsx', 'src/app/i/[code]/page.tsx']) {
    assert.match(await source(path), /<PreviewV2Provider enabled=\{Boolean\(previewV2Network\(\)\)\}>/u, path);
  }
  for (const name of ['PermanentReferralClient', 'InviteeClient']) {
    assert.match(await source(`src/components/${name}.tsx`), /newUsersOnly \? newUsersOnlyHelp\(locale\) : t\.existingHelp/u, name);
  }
  assert.match(await source('src/components/InviteLandingV2.tsx'), /newUsersOnly \? newUsersOnlyCopy\(locale\)\.reassurance : t\.reassurance/u);
});

test('the consent card says in all 29 languages why wallets are asked again', async () => {
  const copy = await source('src/lib/i18n/termsChangedCopy.ts');
  assert.equal(new Set([...copy.matchAll(/^ {2}'?([a-z-]+)'?: '[^']{12,}',$/gmu)].map(([, locale]) => locale)).size, 29);
  assert.match(await source('src/components/LegalConsentGate.tsx'), /termsChanged && <>\{termsChangedCopy\(locale\)\}/u);
});

test('the first five-level round shows a marked estimate in all 29 languages', async () => {
  const copy = await source('src/lib/i18n/firstRoundCopy.ts');
  assert.equal(new Set([...copy.matchAll(/^ {2}'?([a-z-]+)'?: \['[^']{2,}', '[^']{15,}'\],$/gmu)].map(([, locale]) => locale)).size, 29);
  const { wholeB3tr } = await import('../src/lib/i18n/firstRoundCopy.ts');
  assert.equal(wholeB3tr('ko', 3000, true), '약 3,000 B3TR');
  assert.equal(wholeB3tr('de', 3000, true), '~3000 B3TR');
  assert.equal(wholeB3tr('ar', 1800), '\u20661,800 B3TR\u2069');
  // Network leaves the estimate out, and only the first round shows the fixed one on Home.
  const network = await source('src/components/PreviewRewardPanels.tsx');
  assert.match(network, /self&&!data\.sharedBefore&&<div className=\{styles\.mine\}>/u);
  assert.doesNotMatch(network, /firstRoundCopy/u);
  const home = await source('src/components/PreviewRoundPool.tsx');
  assert.match(home, /if\(current\?\.sharedBefore\)\{[\s\S]*FIRST_POOL_ESTIMATE,true\)\}<\/span><small>\{t\.expected\}<\/small>/u);
  assert.equal(home.slice(home.lastIndexOf('return <section')).includes('FIRST_POOL_ESTIMATE'), false);
});
