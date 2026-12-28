import {
  existsSync,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const failures = [];

function read(path) {
  return readFileSync(join(root, path), 'utf8');
}

function requireFile(path) {
  if (!existsSync(join(root, path))) {
    failures.push(`Missing required UI asset: ${path}`);
  }
}

const localeDefinitions = read('src/lib/i18n/locales.ts');
const languageFlag = read('src/components/LanguageFlag.tsx');
const countryCodes = read('src/lib/countryCodes.ts');
const headerLanguageFlags = read('src/app/header-language-flags.css');
const pinnedFlagBase =
  'https://cdn.jsdelivr.net/npm/country-flag-icons@1.6.20/3x2';

const localeEntryPattern =
  /\{ locale: '([^']+)', nativeName: '[^']*', englishName: '[^']*', flagSource: '\/flags\/([a-z]{2})\.svg', flagCountryCode: '([A-Z]{2})', direction:/g;
const localeEntries = [
  ...localeDefinitions.matchAll(localeEntryPattern),
].map((match) => ({
  locale: match[1],
  localCode: match[2],
  countryCode: match[3],
}));
const configuredLocaleCount =
  (localeDefinitions.match(/\{ locale:/g) ?? []).length;

if (
  configuredLocaleCount === 0 ||
  localeEntries.length !== configuredLocaleCount
) {
  failures.push(
    'Every configured locale must declare both a local flag fallback and an explicit ISO flagCountryCode.',
  );
}

for (const { locale, localCode, countryCode } of localeEntries) {
  requireFile(`public/flags/${localCode}.svg`);

  if (localCode.toUpperCase() !== countryCode) {
    failures.push(
      `Locale ${locale} flag fallback does not match flagCountryCode ${countryCode}.`,
    );
  }

  const nativeRule =
    `option[value='${locale}']:checked) { background-image:url('${pinnedFlagBase}/${countryCode}.svg'),url('/flags/${localCode}.svg') !important; }`;
  if (!headerLanguageFlags.includes(nativeRule)) {
    failures.push(
      `Native language flag fallback is missing the shared pinned source for locale: ${locale}`,
    );
  }
}

if (
  !/COUNTRY_FLAG_CDN_BASE[\s\S]*country-flag-icons@1\.6\.20\/3x2/.test(countryCodes) ||
  !/export function countryFlagAssetUrl/.test(countryCodes)
) {
  failures.push(
    'Country and language flags must share one pinned 3:2 country-flag-icons source.',
  );
}

if (
  !/countryFlagAssetUrl/.test(languageFlag) ||
  !/language\.flagCountryCode/.test(languageFlag) ||
  !/failedPrimarySource === primarySource/.test(languageFlag) ||
  !/language\.flagSource/.test(languageFlag)
) {
  failures.push(
    'LanguageFlag must use the shared 3:2 source first and retain the local SVG only as a failure fallback.',
  );
}

for (const [locale, countryCode] of [
  ['bn', 'BD'],
  ['zh-tw', 'TW'],
  ['ko', 'KR'],
  ['es', 'ES'],
]) {
  const mapping = new RegExp(
    `locale: '${locale}'[^\\n]*flagCountryCode: '${countryCode}'`,
  );
  if (!mapping.test(localeDefinitions)) {
    failures.push(
      `Critical flag mapping regressed for locale ${locale}: expected ${countryCode}.`,
    );
  }
}

const spainFlag = read('public/flags/es.svg');
if (
  !/viewBox="0 0 750 500"/.test(spainFlag) ||
  !/translate\(170 182\)/.test(spainFlag)
) {
  failures.push(
    'Spain flag must retain its reviewed small-screen crest detail instead of regressing to a plain red-yellow-red placeholder.',
  );
}

const pickerFiles = {
  'src/components/LanguageSelectV2.tsx': [
    /\.symbol\s*\{[^}]*background\s*:\s*#fff/i,
  ],
  'src/components/AppSettings.tsx': [
    /\.languageSymbol\s*,\s*\.languageOptionSymbol\s*\{[^}]*background\s*:\s*#fff/i,
  ],
  'src/components/HeaderLanguagePickerPortal.tsx': [
    /\.headerLanguageFlag\s*,\s*\.headerLanguageOptionFlag\s*\{[^}]*background\s*:\s*#fff/i,
  ],
};

for (const [path, forbiddenPatterns] of Object.entries(pickerFiles)) {
  const source = read(path);
  for (const pattern of forbiddenPatterns) {
    if (pattern.test(source)) {
      failures.push(`Artificial white flag background returned in ${path}`);
    }
  }
}

const inviteLanding = read('src/components/InviteLandingV2.tsx');
const gameUi = read('src/components/game/GameUi.tsx');
const sharedLanguageControl = /<select\s+className="languageSelect"/.test(gameUi);
if (!sharedLanguageControl || !/<GameScreen\b/.test(inviteLanding)) {
  failures.push('Invite landing language control is not enhanced with app flags.');
}

const inviteLandingCopy = read('src/lib/i18n/inviteLandingCopy.ts');
if (/About 10 min|약 10분|Unos 10 min|約10分|Circa 10 min|Yaklaşık 10 dk|Ongeveer 10 min|Etwa 10 Min|Environ 10 min/.test(inviteLandingCopy)) {
  failures.push('Invite landing must not promise a fixed completion time.');
}
if (!/No VeInvite fee/.test(inviteLandingCopy) || !/VeInvite 이용료 없음/.test(inviteLandingCopy)) {
  failures.push('Invite landing must describe cost as no VeInvite fee instead of claiming all activity is free.');
}
if (/Just three simple steps|세 단계만 완료하면 돼요|只需完成三个步骤|Solo tres pasos sencillos|3つのステップで完了|Solo tre semplici passaggi|Yalnızca üç kolay adım|Slechts drie eenvoudige stappen|Nur drei einfache Schritte|Trois étapes simples/.test(inviteLandingCopy)) {
  failures.push('Invite landing must not imply the detailed onboarding contains exactly three missions.');
}

const inviteeClient = read('src/components/InviteeClient.tsx');
if (!sharedLanguageControl || !/<GameScreen\b/.test(inviteeClient)) {
  failures.push('Invitee language control is not enhanced with app flags.');
}
if (!/class InviteRequestError extends Error/.test(inviteeClient)) {
  failures.push('Invitee transient request errors are not distinguished from invalid links.');
}
if (!/console\.error\('Failed to claim invite:'/m.test(inviteeClient)) {
  failures.push('Invite claim flow can regress to an unhandled checking-state failure.');
}
if (!/active_existing_user/.test(inviteeClient) || !/setErrorCode\('existing'\)/.test(inviteeClient)) {
  failures.push('Active-existing users must continue to receive a dedicated ineligibility state.');
}

const invitePage = read('src/app/i/[code]/page.tsx');
if (/InviteeReviewAutoRefresh/.test(invitePage)) {
  failures.push('Invite page has duplicate background polling alongside InviteeClient.');
}

const inviteProgressRoute = read('src/app/api/invites/[code]/route.ts');
if (!/INVITE_CODE_PATTERN/.test(inviteProgressRoute)) {
  failures.push('Public invite progress endpoint is missing early invite-code validation.');
}
if (!/scope:\s*'invite_progress_code'/.test(inviteProgressRoute)) {
  failures.push('Public invite progress endpoint is missing per-invite throttling.');
}
if (!/scope:\s*'invite_progress_ip'/.test(inviteProgressRoute)) {
  failures.push('Public invite progress endpoint is missing per-IP throttling.');
}

const homeRefresh = read('src/components/InviteStatusAutoRefresh.tsx');
if (!/POLL_INTERVAL_MS\s*=\s*30_000/.test(homeRefresh)) {
  failures.push('Home status polling should stay at the reviewed 30-second interval.');
}
const homeClientForEvidence = read('src/components/HomeClient.tsx');
// The 30s observer is read-only. The sole Home reconciler remains bounded at
// 120s per wallet/invite and never launches payout-capable POSTs in parallel.
if (
  !/EVIDENCE_REFRESH_MS\s*=\s*120_000/.test(homeClientForEvidence) ||
  /method:\s*'POST'/.test(homeRefresh) ||
  !/acceptedActiveInvites\.slice\(0, 2\)/.test(homeClientForEvidence) ||
  !/for \(const invite of dueInvites\)/.test(homeClientForEvidence) ||
  !/evidenceSyncAttemptRef\.current\.set\(key, Date\.now\(\)\)/.test(homeClientForEvidence) ||
  !/signal: AbortSignal\.timeout\(15_000\)/.test(homeClientForEvidence)
) {
  failures.push('Inviter evidence reconciliation must have one bounded, wallet-scoped Home owner.');
}

const walletSessionGate = read(
  'src/components/WalletSessionGate.tsx',
);
if (
  !/addEventListener\(\s*'wallet_disconnected'/.test(walletSessionGate) ||
  !/clearWalletSession\(\)/.test(walletSessionGate)
) {
  failures.push(
    'Wallet disconnect events must revoke the VeInvite server session instead of leaving a stale authentication cookie.',
  );
}

const uiSafety = read('src/app/ui-safety.css');
if (!/\.claimAction\s*\{[^}]*display\s*:\s*none\s*!important/i.test(uiSafety)) {
  failures.push('Legacy manual Claim UI safety rule is missing.');
}

const finalUi = read('src/app/final-ui-hardening.css');
if (!/\.topBar\s+\.utilityActions\s+\.languageSelect\s*\{[^}]*display\s*:\s*none\s*!important/is.test(finalUi)) {
  failures.push('Main home header language selector is visible outside Settings.');
}
if (!/max-width\s*:\s*112px/.test(finalUi)) {
  failures.push('Narrow-screen wallet-chip safeguard is missing.');
}
if (!/flex-direction\s*:\s*row\s*!important/.test(finalUi)) {
  failures.push('Mobile wallet and notification controls can regress to a stacked header layout.');
}
if (!/padding-left\s*:\s*16px\s*!important/.test(finalUi) || !/padding-right\s*:\s*16px\s*!important/.test(finalUi)) {
  failures.push('Reviewed 16px mobile horizontal gutter is missing.');
}
if (
  !/main\.screen\s*>\s*\.topBar,[\s\S]*main\.screen\s*>\s*\.missionCard,[\s\S]*main\.screen\s*>\s*\.guidePage,[\s\S]*main\.screen\s*>\s*\.leaderboardPage,[\s\S]*main\.screen\s*>\s*\.settingsPage,[\s\S]*bottomNavigation\s*>\s*div\s*\{[\s\S]*width\s*:\s*min\(100%,520px\)\s*!important/.test(finalUi)
) {
  failures.push('Home, header, Guide, Leaderboard, Settings, and bottom navigation must share the same reviewed 520px desktop rail.');
}
if (/width\s*:\s*min\(100%,560px\)\s*!important/.test(finalUi)) {
  failures.push('A retired 560px main-app width override returned and can make tabs jump horizontally on desktop.');
}
if (!/labScreen[\s\S]*missionCard[\s\S]*width\s*:\s*min\(100%,520px\)\s*!important/.test(finalUi)) {
  failures.push('UI test home width can drift from the reviewed production 520px rail.');
}
if (!/labScreen[\s\S]*previewNavigation[\s\S]*left\s*:\s*16px\s*!important/.test(finalUi) || !/labScreen[\s\S]*previewNavigation[\s\S]*right\s*:\s*16px\s*!important/.test(finalUi)) {
  failures.push('UI test bottom navigation no longer mirrors the reviewed production gutter.');
}
if (!/min-height\s*:\s*100svh/.test(finalUi)) {
  failures.push('Invite and mission shells are missing the reviewed stable mobile viewport fallback.');
}
if (!/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.pulseDot[\s\S]*\.spinnerLarge[\s\S]*animation\s*:\s*none\s*!important/i.test(finalUi)) {
  failures.push('Motion-heavy progress indicators must respect the OS reduced-motion preference.');
}

const localizedTypography = read('src/app/localized-typography.css');
if (!/\.labScreen/.test(localizedTypography)) {
  failures.push('UI test typography is not covered by the production locale-aware wrapping rules.');
}
if (!/bottomNavigation button \.navLabel,[\s\S]*previewNavigation button span[\s\S]*white-space\s*:\s*normal\s*!important/i.test(localizedTypography)) {
  failures.push('Persistent navigation labels must preserve long translations with reviewed multi-line wrapping.');
}
if (!/bottomNavigation button \.navLabel,[\s\S]*previewNavigation button span[\s\S]*text-wrap\s*:\s*balance/i.test(localizedTypography)) {
  failures.push('Persistent navigation labels are missing balanced multilingual wrapping.');
}
if (/bottomNavigation button \.navLabel,[\s\S]*previewNavigation button span[\s\S]*white-space\s*:\s*nowrap\s*!important/i.test(localizedTypography)) {
  failures.push('Legacy single-line navigation truncation returned.');
}
if (/\\.bottomNavigation button span,/.test(localizedTypography)) {
  failures.push('Navigation icon spans must not inherit multilingual label height or wrapping.');
}
const navigationSource = read('src/components/AppBottomNavigation.tsx');
if (!/grid-template-rows:\s*21px auto/.test(navigationSource)) {
  failures.push('Bottom navigation must allocate an intrinsic-height row for multi-line labels.');
}

if (!/\.rankingTabs button > span\s*\{[\s\S]*white-space\s*:\s*normal\s*!important/i.test(localizedTypography)) {
  failures.push('Leaderboard mode tabs can truncate long translated labels.');
}

const headerLanguagePortal = read(
  'src/components/HeaderLanguagePickerPortal.tsx',
);
if (!/!select\.closest\('\.utilityActions'\)/.test(headerLanguagePortal)) {
  failures.push('Global flag picker can re-create the removed main home language control.');
}
if (
  !/new MutationObserver\(scheduleAttach\)/.test(headerLanguagePortal) ||
  !/requestAnimationFrame/.test(headerLanguagePortal) ||
  !/cancelAnimationFrame/.test(headerLanguagePortal)
) {
  failures.push('Header language picker DOM observation must stay frame-bounded.');
}

const homeClient = read('src/components/HomeClient.tsx');
const rewardForecastCard = read(
  'src/components/PublicRewardForecastCard.tsx',
);
const forecastIndex = homeClient.search(
  /<PublicRewardForecastCard\s+locale=\{locale\}(?:\s+initialForecast=\{initialRewardForecast\})?\s*\/>/,
);
const inviteCardIndex = homeClient.indexOf('className="inviteCard"');
const connectedOnlyIndex = homeClient.indexOf('{wallet ? (', inviteCardIndex);
if (inviteCardIndex < 0 || forecastIndex < inviteCardIndex || connectedOnlyIndex < forecastIndex) {
  failures.push('Reward forecast must follow the invite card on Home for everyone, connected or not.');
}
if (
  /createPortal|MutationObserver|leaderboardPage/.test(rewardForecastCard)
) {
  failures.push('Home reward forecast must not depend on the retired Leaderboard DOM portal.');
}
if (
  !/min-height:142px/.test(rewardForecastCard) ||
  !/<strong>\{amount\}<\/strong>/.test(rewardForecastCard)
) {
  failures.push('Home reward forecast must preserve its stable card and amount footprint without layout shift.');
}
if (
  /amountSkeleton|noteSkeleton|forecastSkeletonPulse/.test(rewardForecastCard)
) {
  failures.push('Home reward forecast must not reintroduce the hard-refresh skeleton pulse.');
}
if (
  existsSync(join(root, 'src/components/PublicRewardForecastPortal.tsx')) ||
  existsSync(join(root, 'src/components/DeferredStartupExtras.tsx'))
) {
  failures.push('Retired Leaderboard forecast portal/deferred loader returned.');
}

const copyHardening = read('src/lib/i18n/copyHardening.ts');
if (!/ENTRY_REJECTION_COPY/.test(copyHardening)) {
  failures.push('Invite rejection copy must use the reviewed shared privacy-safe source.');
}

const entryRejectionCopy = read('src/lib/i18n/entryRejectionCopy.ts');
for (const locale of [
  'en', 'ko', 'zh', 'hi', 'es', 'ja',
  'it', 'tr', 'nl', 'de', 'fr',
]) {
  if (!new RegExp(`\\b${locale}:\\s*\\{`).test(entryRejectionCopy)) {
    failures.push(`Invite rejection copy is incomplete for locale: ${locale}`);
  }
}
if (/B3TR|Allocation Voting|12\s*(completed|round|rounds)|12개|transaction|txId|checkedBlock|dormancy/i.test(entryRejectionCopy)) {
  failures.push('Public invite rejection copy exposes eligibility evidence or timing details that could help users reverse-engineer the rule.');
}
if (!/Recent VeBetterDAO activity was found/.test(entryRejectionCopy) || !/최근 VeBetterDAO 활동 이력이 확인/.test(entryRejectionCopy)) {
  failures.push('Invite rejection copy no longer gives users a clear high-level reason.');
}

const uiTestPage = read('src/app/ui-test/page.tsx');
if (!/InviteRejectionPreview/.test(uiTestPage)) {
  failures.push('UI test page must mirror the production invite-ineligibility feedback.');
}
if (!/PRODUCTION PARITY/.test(uiTestPage)) {
  failures.push('UI test page must state that it mirrors the production UI baseline.');
}
requireFile('src/components/InviteRejectionPreview.tsx');

const rejectionPreview = read('src/components/InviteRejectionPreview.tsx');
if (!/INVITEE_COPY/.test(rejectionPreview) || !/t\.errors\.existing/.test(rejectionPreview) || !/t\.existingHelp/.test(rejectionPreview)) {
  failures.push('UI test rejection preview is not using the exact production rejection copy.');
}

const legalCopy = read('src/lib/i18n/legalCopy.ts');
for (const locale of [
  'en', 'ko', 'zh', 'hi', 'es', 'ja',
  'it', 'tr', 'nl', 'de', 'fr',
]) {
  const matches = legalCopy.match(new RegExp(`\\b${locale}:\\s*\\{`, 'g')) ?? [];
  if (matches.length < 2) {
    failures.push(`Legal privacy and terms copy is incomplete for locale: ${locale}`);
  }
}

const privacyPage = read('src/app/privacy/page.tsx');
const termsPage = read('src/app/terms/page.tsx');
if (!/LocalizedLegalPage kind="privacy"/.test(privacyPage)) {
  failures.push('Privacy page is not routed through the localized legal renderer.');
}
if (!/LocalizedLegalPage kind="terms"/.test(termsPage)) {
  failures.push('Terms page is not routed through the localized legal renderer.');
}

const layout = read('src/app/layout.tsx');
if (!/LocaleHydrationShield/.test(layout)) {
  failures.push('Initial locale hydration shield is missing and can expose an English first-paint flash.');
}
if (!/final-ui-hardening\.css/.test(layout)) {
  failures.push('Final production UI safeguards are not loaded by the root layout.');
}

if (failures.length > 0) {
  console.error('UI stability gate failed:');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log('UI stability gate passed.');
