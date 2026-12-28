import {
  buildLeaderboardPreviewScenario,
  DEFAULT_LEADERBOARD_PREVIEW_SCENARIO,
} from '../tests/fixtures/leaderboardPreviewScenarios.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const failures = [];
const read = (path) => readFileSync(join(root, path), 'utf8');

const route = read('src/app/api/leaderboard/route.ts');
const leaderboardEntry = read('src/components/PublicLeaderboard.tsx');
const leaderboardHub = read('src/components/PublicLeaderboardHub.tsx');
const countryFlag = read('src/components/CountryFlag.tsx');
const countryCodes = read('src/lib/countryCodes.ts');
const countryRoute = read('src/app/api/leaderboard/country/route.ts');
const leaderboard = read('src/components/InviterLeaderboard.tsx');
const layoutPolish = read('src/components/SecondaryPageLayoutPolish.tsx');
const appProviders = read('src/components/AppProviders.tsx');
const migration = read('supabase/migrations/20260829043433_add_public_lifetime_leaderboard.sql');

if (!/LEADERBOARD_SIZE\s*=\s*100/.test(route) || !/p_limit:\s*LEADERBOARD_SIZE/.test(route)) {
  failures.push('Public leaderboard API must retain the reviewed Top 100 limit.');
}
if (/'get_public_lifetime_leaderboard'\s*,/.test(route)) {
  failures.push('Leaderboard fallback must not call the retired legacy RPC.');
}
if (
  !/const readLeaderboardWithoutMovement = \(\) =>[\s\S]*'get_public_lifetime_leaderboard_v2'[\s\S]*p_comparison_round_id:\s*null/.test(route) ||
  !/fallbackResult = await readLeaderboardWithoutMovement\(\)/.test(route)
) {
  failures.push('Leaderboard fallback must reuse the authoritative v2 ranking with movement disabled.');
}
if (!/least\(coalesce\(p_limit,\s*5\),\s*100\)/.test(migration)) {
  failures.push('Leaderboard RPC no longer preserves its hard 100-entry ceiling.');
}
if (/\.slice\(0,\s*5\)/.test(leaderboard) || !/PUBLIC_RANK_LIMIT\s*=\s*100/.test(leaderboard)) {
  failures.push('Leaderboard UI regressed from the reviewed Top 100 behavior.');
}
if (!/RANK_SLOTS\s*=\s*Array\.from\([\s\S]*length:\s*PUBLIC_RANK_LIMIT/.test(leaderboard)) {
  failures.push('Ranks 1-100 must remain one continuous scrollable slot list.');
}
if (/className="myRankCard"|className="myRankButton"|className="rankPrimary"/.test(leaderboard)) {
  failures.push('Retired nested/separate rank wrappers must not return.');
}
if (!/currentUserInList/.test(leaderboard) || !/trailingCurrentUser/.test(leaderboard) || !/className="rankDivider"/.test(leaderboard)) {
  failures.push('Outside-Top-100 current-wallet fallback row is missing.');
}
if (
  !/currentWalletInDisplayedRanking/.test(leaderboardHub) ||
  !/personalizationUnavailable/.test(leaderboardHub) ||
  !/retryPersonalization/.test(leaderboardHub) ||
  !/pendingCurrentWallet=\{pendingCurrentWallet\}/.test(leaderboardHub) ||
  !/pendingCurrentWallet\?: string \| null/.test(leaderboard) ||
  !/className="rankRow compact current trailingCurrent pendingCurrent"/.test(leaderboard) ||
  !/data-current-wallet-pending="true"/.test(leaderboard)
) {
  failures.push('Outside-Top-100 current-wallet personalization must reserve a stable trailing row while rank data resolves.');
}
if (!/<span>⋮<\/span>/.test(leaderboard)) {
  failures.push('Outside-Top-100 current-wallet row must use the compact vertical ellipsis separator.');
}
if (!/font-variant-numeric:tabular-nums/.test(leaderboard)) {
  failures.push('Leaderboard numeric columns must keep tabular numerals.');
}
if (/\.rows\s*\{[^}]*overflow(?:-y)?\s*:/s.test(leaderboard)) {
  failures.push('Leaderboard row wrapper must not add a second nested scroller.');
}

if (
  !/import \{ PublicLeaderboard as InviterLeaderboard \} from '\.\/InviterLeaderboard';/.test(leaderboardEntry) ||
  !/import \{ PublicLeaderboardHub \} from '\.\/PublicLeaderboardHub';/.test(leaderboardEntry) ||
  !/if \(previewData\)[\s\S]*<InviterLeaderboard[\s\S]*previewData=\{previewData\}/.test(leaderboardEntry) ||
  !/<PublicLeaderboardHub[\s\S]*locale=\{locale\}[\s\S]*wallet=\{wallet\}/.test(leaderboardEntry)
) {
  failures.push('Leaderboard entry point must preserve QA preview behavior and route only the live view through the country hub.');
}
if (
  !/import \{ PublicLeaderboard as InviterLeaderboard \} from '\.\/InviterLeaderboard';/.test(leaderboardHub) ||
  !/<InviterLeaderboard[\s\S]*previewData=\{displayData(?:\s*\?\?\s*undefined)?\}/.test(leaderboardHub) ||
  !/<InviterLeaderboard[\s\S]*managedByHub[\s\S]*surface="ranking"/.test(leaderboardHub) ||
  !/type RankingView = 'inviter' \| 'country'/.test(leaderboardHub) ||
  !/const displayData = useMemo<PublicLeaderboardResponse \| null>/.test(leaderboardHub) ||
  !/currentUser:\s*resolvedCurrentUser/.test(leaderboardHub)
) {
  failures.push('Country hub must embed the reviewed inviter leaderboard with the public snapshot plus resolved current-wallet personalization.');
}

if (
  !/normalizeIsoCountryCode/.test(countryFlag) ||
  !/countryFlagAssetUrl/.test(countryFlag) ||
  !/onError=\{\(\) => setFailedCode\(normalized\)\}/.test(countryFlag) ||
  !/COUNTRY_FLAG_CDN_BASE[\s\S]*country-flag-icons@1\.6\.20\/3x2/.test(countryCodes) ||
  !/countryFlagAssetUrl/.test(countryCodes) ||
  /LOCALE_DEFINITIONS|String\.fromCodePoint|countryFlagEmoji/.test(countryFlag)
) {
  failures.push('Country flags must use the shared pinned 3:2 SVG source with a vector fallback instead of OS emoji rendering.');
}
if (
  !/'PA'/.test(countryCodes) ||
  !/normalizeIsoCountryCode/.test(countryRoute) ||
  /COUNTRY_PATTERN/.test(countryRoute)
) {
  failures.push('Country leaderboard must validate real ISO country codes and retain Panama SVG coverage.');
}

if (!/import \{ SecondaryPageLayoutPolish \} from '\.\/SecondaryPageLayoutPolish';/.test(appProviders) || !/<SecondaryPageLayoutPolish\s*\/>/.test(appProviders)) {
  failures.push('Shared secondary-page polish layer must remain mounted.');
}
if (/LeaderboardLaurelPreviewOverride/.test(appProviders)) {
  failures.push('Preview-only leaderboard override must never be mounted in production.');
}
if (!/\.leaderboardPage \.rankingTopline\s*\{[\s\S]*?display:none\s*!important/.test(layoutPolish)) {
  failures.push('The redundant visible Top 100 badge returned.');
}

if (!/\.leaderboardPage \.tableHeader,[\s\S]*\.leaderboardPage \.rankRow\s*\{[\s\S]*display:grid\s*!important[\s\S]*grid-template-columns:12fr 40fr 20fr 28fr\s*!important[\s\S]*column-gap:0\s*!important/.test(layoutPolish)) {
  failures.push('Leaderboard header and rows must share the reviewed proportional 12/40/20/28 grid.');
}
if (!/--leaderboard-content-inset:12px[\s\S]*--leaderboard-scrollbar-width:5px/.test(layoutPolish) || !/padding-inline:var\(--leaderboard-content-inset\)\s*!important/.test(layoutPolish)) {
  failures.push('Leaderboard header and rows must share one code-defined content inset and scrollbar width.');
}
if (
  !/\.leaderboardPage \.rankStack\s*\{[\s\S]*grid-column:1\s*!important/.test(layoutPolish) ||
  !/\.leaderboardPage \.walletCell\s*\{[\s\S]*grid-column:2\s*!important/.test(layoutPolish) ||
  !/\.leaderboardPage \.completedMetric\s*\{[\s\S]*grid-column:3\s*!important/.test(layoutPolish) ||
  !/\.leaderboardPage \.rewardMetric\s*\{[\s\S]*grid-column:4\s*!important/.test(layoutPolish)
) {
  failures.push('Leaderboard visible values must stay pinned to columns 1-4.');
}
if (!/\.leaderboardPage \.rankingCard\s*\{[\s\S]*--leaderboard-row-height:50px/.test(layoutPolish)) {
  failures.push('Desktop leaderboard must keep the reviewed compact row height.');
}
if (!/\.leaderboardPage \.rankScroll\s*\{[\s\S]*height:calc\(var\(--leaderboard-row-height\) \* 5\)\s*!important[\s\S]*overflow-y:auto\s*!important/.test(layoutPolish)) {
  failures.push('Leaderboard viewport must show exactly five rows before scrolling.');
}
if (!/\.leaderboardPage \.rankRow,[\s\S]*\.leaderboardPage \.rankRow\.compact\s*\{[\s\S]*height:var\(--leaderboard-row-height\)\s*!important[\s\S]*min-height:var\(--leaderboard-row-height\)\s*!important/.test(layoutPolish)) {
  failures.push('Every rank slot must use the same fixed row height so the five-row viewport cannot collapse.');
}
if (!/\.leaderboardPage \.tableHeader,[\s\S]*\.leaderboardPage \.rankRow\.trailingCurrent\s*\{[\s\S]*overflow-y:scroll\s*!important[\s\S]*scrollbar-gutter:stable\s*!important/.test(layoutPolish)) {
  failures.push('Header and trailing current-user row must reserve the same scrollbar lane as the ranked rows.');
}
if (!/\.leaderboardPage \.rankScroll::-webkit-scrollbar\s*\{?[\s\S]*width:var\(--leaderboard-scrollbar-width\)/.test(layoutPolish) && !/\.leaderboardPage \.rankRow\.trailingCurrent::-webkit-scrollbar,[\s\S]*\.leaderboardPage \.rankScroll::-webkit-scrollbar\s*\{[\s\S]*width:var\(--leaderboard-scrollbar-width\)/.test(layoutPolish)) {
  failures.push('Leaderboard scrollbar lane must use the shared code-defined width.');
}

if (!/\.leaderboardPage \.rankValue\s*\{[\s\S]*min-inline-size:3ch\s*!important[\s\S]*font-variant-numeric:tabular-nums lining-nums\s*!important[\s\S]*font-feature-settings:"tnum" 1,"lnum" 1\s*!important/.test(layoutPolish)) {
  failures.push('Rank numerals must use one stable tabular numeric axis from 1 through 100+.');
}
if (
  !/:not\(\.placeholderRow\):nth-child\(1\)[\s\S]*#f1bd34/.test(layoutPolish) ||
  !/:not\(\.placeholderRow\):nth-child\(2\)[\s\S]*#c8cbd0/.test(layoutPolish) ||
  !/:not\(\.placeholderRow\):nth-child\(3\)[\s\S]*#c98252/.test(layoutPolish)
) {
  failures.push('Only real Top 3 entries may receive gold, silver, and bronze podium emphasis.');
}
if (!/:not\(\.placeholderRow\):nth-child\(-n\+3\)[\s\S]*rankValue::before,[\s\S]*rankValue::after[\s\S]*content:""\s*!important[\s\S]*position:absolute\s*!important[\s\S]*pointer-events:none\s*!important/.test(layoutPolish)) {
  failures.push('Real Top 3 ranks must use presentation-only absolute CSS laurels that cannot move the numeral or grid.');
}
if (/rankValue::before,[\s\S]*rankValue::after[\s\S]*(?:url\(|-webkit-mask:url)/.test(layoutPolish)) {
  failures.push('Top 3 laurels must remain CSS-drawn and must not depend on image or mask assets.');
}

if (!/\.leaderboardPage \.rankRow\.current,[\s\S]*background:var\(--gx-soft\)\s*!important[\s\S]*border:0\s*!important[\s\S]*outline:0\s*!important[\s\S]*box-shadow:none\s*!important/.test(layoutPolish)) {
  failures.push('Connected ranked wallet must retain fill-only highlighting with no border or shadow.');
}

if (!/\.leaderboardPage \.rankDivider\s*\{[\s\S]*min-height:18px\s*!important[\s\S]*place-items:center\s*!important/.test(layoutPolish) || !/\.leaderboardPage \.rankRow\.trailingCurrent\s*\{[\s\S]*height:var\(--leaderboard-row-height\)\s*!important/.test(layoutPolish)) {
  failures.push('Outside-Top-100 current-wallet display must stay compact and visually connected to the table.');
}
if (!/\.leaderboardPage \.walletCell\s*\{[\s\S]*gap:9px\s*!important[\s\S]*overflow:hidden\s*!important/.test(layoutPolish)) {
  failures.push('Inviter avatar and wallet address must retain a real gap and clipped cell boundary.');
}
if (!/\.leaderboardPage \.walletAvatar\s*\{[\s\S]*flex:0 0 22px\s*!important[\s\S]*background:transparent\s*!important[\s\S]*box-shadow:none\s*!important/.test(layoutPolish)) {
  failures.push('Resolved wallet avatars must not have a VeInvite-colored layer behind them.');
}
if (!/\.leaderboardPage \.walletAvatar:empty\s*\{[\s\S]*background:var\(--gx-soft\)\s*!important/.test(layoutPolish)) {
  failures.push('Empty avatar hosts must reserve a neutral loading circle.');
}
if (/\.leaderboardPage \.walletAvatar:empty\s*\{[\s\S]*radial-gradient\((?:circle|ellipse) at 50% (?:35%|82%),#eec04c/.test(layoutPolish)) {
  failures.push('Retired head-and-shoulders avatar silhouette must not return.');
}
if (/\.walletAvatar img\[src\^=['"]data:image\/svg\+xml['"]\][\s\S]*?display:none/.test(leaderboardEntry)) {
  failures.push('VeChain Picasso/data-SVG avatars must not be blanket-hidden.');
}
if (!/\.leaderboardPage \.walletAvatar img\s*\{[\s\S]*object-fit:contain\s*!important[\s\S]*object-position:center\s*!important/.test(layoutPolish)) {
  failures.push('Resolved VET Domains avatar must be shown without enlargement or crop.');
}
if (!/\.leaderboardPage \.walletText\s*\{[\s\S]*max-width:calc\(100% - 31px\)\s*!important[\s\S]*text-overflow:ellipsis\s*!important[\s\S]*white-space:nowrap\s*!important/.test(layoutPolish)) {
  failures.push('Wallet text must reserve avatar space instead of overlapping it.');
}
if (!/@media \(max-width:420px\)[\s\S]*--leaderboard-row-height:46px[\s\S]*--leaderboard-content-inset:8px[\s\S]*gap:6px\s*!important[\s\S]*flex-basis:18px\s*!important/.test(layoutPolish)) {
  failures.push('Reviewed 420px row height, shared inset, and inviter identity spacing are missing.');
}
if (!/@media \(max-width:360px\)[\s\S]*--leaderboard-row-height:44px[\s\S]*--leaderboard-content-inset:6px[\s\S]*gap:5px\s*!important[\s\S]*flex-basis:16px\s*!important/.test(layoutPolish)) {
  failures.push('Reviewed 360px row height, shared inset, and inviter identity spacing are missing.');
}

if (
  !/<span className="rankStack">[\s\S]*<strong className="rankValue">[\s\S]*<span className="walletCell">[\s\S]*<span className="rankMetric completedMetric">[\s\S]*<span className="rankMetric rewardMetric">/.test(leaderboard) ||
  !/\.rankStack\s*\{[\s\S]*grid-column:1;[\s\S]*flex-direction:column/.test(leaderboard)
) {
  failures.push('Rank plus movement must remain one first-column stack followed by inviter, invite count, and reward columns in that exact order.');
}
if (!/className="walletAvatar"/.test(leaderboard)) {
  failures.push('Neutral wallet-avatar fallback is missing from leaderboard rows.');
}
if (!/rank:\s*0,[\s\S]*completedReferrals:\s*0,[\s\S]*totalRewardWei:\s*'0'/.test(leaderboard)) {
  failures.push('Unranked connected wallet must retain rank dash, invite count 0, and reward 0 B3TR source data.');
}
if (/trailingCurrent[\s\S]*completedMetric[\s\S]*content:\s*['"]—['"]/.test(leaderboard)) {
  failures.push('Approved unranked layout shows invite count 0; do not replace it with a CSS dash.');
}

const insidePreview =
  buildLeaderboardPreviewScenario('inside');
const outsidePreview =
  buildLeaderboardPreviewScenario('outside');
const unrankedPreview =
  buildLeaderboardPreviewScenario(
    DEFAULT_LEADERBOARD_PREVIEW_SCENARIO,
  );

if (insidePreview.leaders.length !== 100) {
  failures.push('Leaderboard regression fixture must exercise a full 100-row preview.');
}
if (
  outsidePreview.currentUser?.rank !== 137 ||
  outsidePreview.currentUser?.rankMovement !== 'DOWN'
) {
  failures.push('Leaderboard regression fixture must cover the current-wallet outside-Top-100 state.');
}
if (
  DEFAULT_LEADERBOARD_PREVIEW_SCENARIO !== 'unranked' ||
  unrankedPreview.leaders.length !== 0 ||
  unrankedPreview.currentUser !== null ||
  unrankedPreview.comparison.available !== false
) {
  failures.push('Leaderboard regression fixture must default to the exact unranked zero-invite state that previously regressed in production.');
}

if (failures.length > 0) {
  console.error('Leaderboard stability gate failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('Leaderboard stability gate passed.');