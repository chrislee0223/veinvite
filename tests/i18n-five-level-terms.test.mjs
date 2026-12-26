import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const packs = ['african', 'arabicScript', 'bengaliTelugu', 'devanagari', 'eastAsian', 'germanicSlavic', 'romance', 'southeastAsian', 'turkishGreek'];

test('the five-level Terms are complete in 29 languages', async () => {
  const modules = await Promise.all(packs.map((name) => import(`../src/lib/i18n/fiveLevelTerms/${name}.ts`)));
  const terms = modules.flatMap((module) => Object.entries(module));
  assert.equal(terms.length, 29);
  // Egyptian and standard Arabic share the heading.
  assert.equal(new Set(terms.map(([, copy]) => copy.claimHeading)).size, 28);
  for (const field of ['intro', 'eligibility', 'rewards', 'claim']) {
    assert.equal(new Set(terms.map(([, copy]) => copy[field])).size, 29, `${field} is translated`);
  }
  for (const [locale, copy] of terms) {
    assert.match(copy.intro, /VeInvite[\s\S]*VeBetterDAO|VeBetterDAO[\s\S]*VeInvite/u, locale);
    assert.match(copy.eligibility, /Allocation Voting/u, locale);
    assert.match(copy.rewards, /dApp/u, locale);
    assert.match(copy.claim, /X/u, locale);
    // Sharing earns something extra. It is never described as a share cut from the reward.
    assert.doesNotMatch(copy.claim, /10|%|٪/u, locale);
  }
});

test('both places that show the Terms switch with the five-level rewards', async () => {
  for (const name of ['LocalizedLegalPage', 'LegalDocumentSheet']) {
    assert.match(await source(`src/components/${name}.tsx`), /legalDocumentCopy\(kind, locale, useContext\(PreviewV2\)\)/u);
  }
  assert.match(await source('src/app/layout.tsx'), /<PreviewV2Provider enabled=\{Boolean\(previewV2Network\(\)\)\}>\s*<AppProviders>/u);
  assert.match(await source('src/lib/i18n/fiveLevelTerms/index.ts'), /if \(kind !== 'terms' \|\| !fiveLevel\) return copy;/u);
});
