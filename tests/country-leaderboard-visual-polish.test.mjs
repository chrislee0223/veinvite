import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const hub = readFileSync(
  join(root, 'src/components/PublicLeaderboardHub.tsx'),
  'utf8',
);
const countryFlag = readFileSync(
  join(root, 'src/components/CountryFlag.tsx'),
  'utf8',
);
const countryCodes = readFileSync(
  join(root, 'src/lib/countryCodes.ts'),
  'utf8',
);
const countryCopy = readFileSync(
  join(root, 'src/lib/i18n/countryLeaderboardCopy.ts'),
  'utf8',
);
const layoutCss = readFileSync(
  join(root, 'src/app/leaderboard-country-horizontal-balance.css'),
  'utf8',
);

test('country ranking renders flags instead of country-code badges', () => {
  assert.match(hub, /<CountryFlag countryCode=\{row\.countryCode\} \/>/);
  assert.doesNotMatch(hub, /className="countryCode"/);
  assert.match(countryFlag, /normalizeIsoCountryCode/);
  assert.match(countryFlag, /countryFlagAssetUrl/);
  assert.match(countryCodes, /country-flag-icons@1\.6\.20\/3x2/);
  assert.match(countryCodes, /export function countryFlagAssetUrl/);
  assert.match(countryFlag, /src=\{countryFlagAssetUrl\(isoCountryCode\)\}/);
  assert.match(countryFlag, /object-fit:contain;/);
  assert.doesNotMatch(countryFlag, /LOCALE_DEFINITIONS/);
  assert.doesNotMatch(countryFlag, /String\.fromCodePoint/);
});

test('unknown country uses a crisp vector fallback instead of an emoji globe', () => {
  assert.match(countryFlag, /countryFlagUnknownFrame/);
  assert.match(countryFlag, /countryFlagUnknownIcon/);
  assert.match(countryFlag, /<svg/);
  assert.doesNotMatch(countryFlag, /return '🌐'/);
  assert.doesNotMatch(countryFlag, /countryFlagEmoji/);
});

test('country header uses a short localized country label', () => {
  assert.match(hub, /countryCopy\.country/);
  assert.match(countryCopy, /country: string/);
  assert.match(countryCopy, /ko:\s*\{[\s\S]*country: '국가'/);
});

test('country rows use five columns with country at inline start and compact metrics', () => {
  assert.match(
    layoutCss,
    /grid-template-columns: 80px minmax\(0, 1fr\) 64px 64px 72px;/,
  );
  assert.match(
    layoutCss,
    /\.countryHeader \.countryHeaderCountry \{[\s\S]*text-align: start;/,
  );
  assert.match(
    layoutCss,
    /\.countryIdentity \{[\s\S]*justify-content: flex-start;[\s\S]*text-align: start;/,
  );
  assert.match(layoutCss, /\.countryMetricValue \{[\s\S]*direction: ltr;[\s\S]*unicode-bidi: isolate;/);
});

test('internal row separators stay removed while the active tab underline remains', () => {
  assert.match(
    hub,
    /\.rankingTabs \{[\s\S]*border-bottom:0;/,
  );
  assert.match(
    layoutCss,
    /\.countryHeader \{[\s\S]*border-bottom: 0;/,
  );
  assert.match(
    layoutCss,
    /\.countryRow,[\s\S]*\.countryPlaceholderRow \{[\s\S]*border-bottom: 0;/,
  );
  assert.match(
    hub,
    /\.inviterInside \.tableHeader \{[\s\S]*border-bottom:0 !important;/,
  );
  assert.match(
    hub,
    /\.inviterInside \.rankRow \{[\s\S]*border-bottom:0 !important;/,
  );
  assert.match(hub, /\.rankingTabs button\.active::after/);
});

test('top three country ranks receive restrained medal emphasis', () => {
  assert.match(hub, /data-rank=\{row\.rank <= 3 \? row\.rank : undefined\}/);
  assert.match(layoutCss, /\.countryRow\[data-rank='1'\] \.countryRank/);
  assert.match(layoutCss, /\.countryRow\[data-rank='2'\] \.countryRank/);
  assert.match(layoutCss, /\.countryRow\[data-rank='3'\] \.countryRank/);
});

test('total arrivals remain the strongest numeric emphasis', () => {
  assert.match(layoutCss, /\.countryReturning \{[\s\S]*color: var\(--gx-sub\);/);
  assert.match(layoutCss, /\.countryTotal \{[\s\S]*color: var\(--gx-gold-text\);[\s\S]*font-weight: 900;/);
});
