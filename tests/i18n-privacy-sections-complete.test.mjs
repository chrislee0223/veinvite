import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(`../src/lib/i18n/${path}`, import.meta.url), 'utf8');

// A missing entry does not fail at run time: the privacy notice just skips that section.
test('every language has every extra privacy section', async () => {
  const locales = [...(await read('locales.ts')).matchAll(/locale: '([a-z-]+)'/g)].map((match) => match[1]);
  assert.equal(new Set(locales).size, 29);
  const standalone = await read('localePacks/czechStandalonePrivacy.ts') +
    await read('localePacks/greekStandalonePrivacy.ts');
  const register = await read('localePacks/registerExpandedLocales.ts');
  assert.match(register, /registerCzechStandalonePrivacyCopy\(\);\s*registerGreekStandalonePrivacyCopy\(\);/);
  for (const [file, table] of [
    ['privacyUsageAnalyticsCopy.ts', 'PRIVACY_USAGE_ANALYTICS_COPY'],
    ['privacyUsageAnalyticsControlCopy.ts', 'PRIVACY_USAGE_ANALYTICS_CONTROL_COPY'],
    ['privacyProductAnalyticsCopy.ts', 'PRIVACY_PRODUCT_ANALYTICS_COPY'],
    ['privacyNetworkEngagementCopy.ts', 'PRIVACY_NETWORK_ENGAGEMENT_COPY'],
    ['privacyWalletLanguageCopy.ts', 'PRIVACY_WALLET_LANGUAGE_COPY'],
    ['privacySecurityClientCopy.ts', 'PRIVACY_SECURITY_CLIENT_COPY'],
    ['privacyCountryObservationCopy.ts', 'PRIVACY_COUNTRY_OBSERVATION_COPY'],
  ]) {
    const source = await read(file);
    const missing = locales.filter((locale) =>
      !new RegExp(`^  '?${locale}'?: \\{`, 'm').test(source) &&
      !standalone.includes(`${table}.${locale} = `));
    assert.deepEqual(missing, [], file);
  }
});
