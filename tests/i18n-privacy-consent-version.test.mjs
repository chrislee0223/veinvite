import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) =>
  readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const [
  legalConsent,
  consentRoute,
  consentGate,
  usagePrivacyCopy,
  productPrivacyCopy,
] = await Promise.all([
  read('src/lib/legalConsent.ts'),
  read('src/app/api/legal/consent/route.ts'),
  read('src/components/LegalConsentGate.tsx'),
  read('src/lib/i18n/privacyUsageAnalyticsCopy.ts'),
  read('src/lib/i18n/privacyProductAnalyticsCopy.ts'),
]);

test('September 6 analytics retention update advances Privacy without changing Terms', () => {
  assert.match(
    legalConsent,
    /CURRENT_TERMS_VERSION\s*=\s*1/,
  );
  assert.match(
    legalConsent,
    /CURRENT_PRIVACY_VERSION\s*=\s*3/,
  );
  assert.match(
    legalConsent,
    /365 days[\s\S]*verified protected[\s\S]*archive/i,
  );
  assert.match(
    usagePrivacyCopy,
    /Anonymous usage analytics/,
  );
  assert.match(
    productPrivacyCopy,
    /Last updated: September 6, 2026/,
  );
  assert.match(productPrivacyCopy, /up to 365 days/i);
  assert.match(productPrivacyCopy, /protected long-term archive/i);
});

test('server and gate both require the current privacy version', () => {
  assert.match(
    consentRoute,
    /\.eq\('privacy_version', CURRENT_PRIVACY_VERSION\)/,
  );
  assert.match(
    consentRoute,
    /privacy_version:\s*CURRENT_PRIVACY_VERSION/,
  );
  assert.match(
    consentGate,
    /CURRENT_PRIVACY_VERSION/,
  );
  assert.match(
    consentGate,
    /legacyAgreementMatches\([\s\S]*'\/privacy',[\s\S]*CURRENT_PRIVACY_VERSION/,
  );
});

test('the policy popup beside the consent button shows the same sections as the full page', async () => {
  const [page, sheet] = await Promise.all([
    read('src/components/LocalizedLegalPage.tsx'),
    read('src/components/LegalDocumentSheet.tsx'),
  ]);
  const sections = (source) => [...new Set(source.match(/key="[a-z-]+-privacy"/g))].sort();
  assert.equal(sections(page).length, 6);
  assert.deepEqual(sections(sheet), sections(page));
});
