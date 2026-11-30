import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [
  bootstrap,
  homePage,
  referralPage,
  invitePage,
  walletGate,
  legalGate,
  languageSync,
  countrySync,
  sessionProbe,
  runtimeGuard,
] = await Promise.all([
  readFile(
    new URL('../src/lib/walletSessionBootstrapServer.ts', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/app/page.tsx', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/app/r/[key]/page.tsx', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/app/i/[code]/page.tsx', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/components/WalletSessionGate.tsx', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/components/LegalConsentGate.tsx', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/components/WalletLanguagePreferenceSync.tsx', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/components/WalletCountryObservationSync.tsx', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/lib/walletSessionClientProbe.ts', import.meta.url),
    'utf8',
  ),
  readFile(
    new URL('../src/components/RuntimeVersionGuard.tsx', import.meta.url),
    'utf8',
  ),
]);

test('server startup bootstrap resolves restriction and legal consent together', () => {
  assert.match(
    bootstrap,
    /Promise\.allSettled\(\[[\s\S]*loadActiveSybilV2Restriction[\s\S]*readInitialLegalConsentStatus/s,
  );
  assert.match(
    bootstrap,
    /initialLegalConsentStatus/,
  );
  assert.match(
    bootstrap,
    /wallet_legal_consents/,
  );
});

test('Home and referral routes seed legal consent into the wallet gate', () => {
  assert.match(homePage, /readWalletSessionBootstrap/);
  assert.doesNotMatch(homePage, /getWalletSessionFromTokens/);
  assert.match(homePage, /initialLegalConsentStatus/);
  assert.match(referralPage, /initialLegalConsentStatus/);
  assert.match(invitePage, /initialLegalConsentStatus/);
  assert.match(walletGate, /initialLegalConsentStatus/);
  assert.match(walletGate, /initialConsentStatus=/);
});

test('legal consent skips the client GET when server state is already known', () => {
  assert.match(
    legalGate,
    /if \(initialConsentStatus === 'accepted'\) \{[\s\S]*setState\('accepted'\);[\s\S]*return;/s,
  );
  assert.match(
    legalGate,
    /if \(initialConsentStatus === 'missing'\) \{[\s\S]*resolveMissingConsent\(\)/s,
  );
  assert.match(
    legalGate,
    /hasLegacyCurrentConsent/,
  );
});

test('startup preference sync shares one short-lived session probe', () => {
  for (const source of [languageSync, countrySync]) {
    assert.match(source, /hasCurrentWalletSession/);
    assert.doesNotMatch(source, /fetch\('\/api\/auth\/session'/);
    assert.match(source, /WALLET_SESSION_READY_EVENT/);
  }

  assert.match(sessionProbe, /fetch\('\/api\/auth\/session'/);
  assert.match(sessionProbe, /inFlightProbe/);
  assert.match(sessionProbe, /SESSION_PROBE_CACHE_MS\s*=\s*2_000/);
  assert.match(
    sessionProbe,
    /clearWalletSessionClientProbeCache/,
  );
  assert.match(sessionProbe, /probeGeneration \+= 1/);
  assert.match(
    sessionProbe,
    /generation !== probeGeneration/,
  );
  assert.match(
    sessionProbe,
    /SESSION_CLEARED_EVENT[\s\S]*veinvite-wallet-session-cleared/,
  );
  assert.match(
    sessionProbe,
    /SESSION_INVALID_EVENT[\s\S]*veinvite-wallet-session-invalid/,
  );
  assert.match(
    sessionProbe,
    /ensureProbeInvalidationListeners\(\)/,
  );
});

test('runtime version check waits for startup and browser idle time', () => {
  assert.match(runtimeGuard, /requestIdleCallback/);
  assert.match(runtimeGuard, /APP_READY_EVENT/);
  assert.match(runtimeGuard, /PROVIDER_READY_EVENT/);
  assert.match(
    runtimeGuard,
    /window\.location\.pathname !== '\/'/,
  );
  assert.match(
    runtimeGuard,
    /veinviteAppReady === 'true'/,
  );
  assert.match(
    runtimeGuard,
    /STARTUP_VERSION_CHECK_TIMEOUT_MS = 2_000/,
  );
  assert.match(
    runtimeGuard,
    /STARTUP_VERSION_FAILSAFE_MS = 10_000/,
  );
  assert.match(
    runtimeGuard,
    /startupFailsafeId = window\.setTimeout\([\s\S]*void checkVersion\(true\)[\s\S]*STARTUP_VERSION_FAILSAFE_MS/s,
  );
  assert.match(
    runtimeGuard,
    /clearStartupFailsafe\(\)[\s\S]*scheduleCheck\(true\)/,
  );
  assert.doesNotMatch(
    runtimeGuard,
    /useEffect\(\(\) => \{\s*void checkVersion\(true\)/s,
  );
});


test('passive Home invite reads share one request, but explicit reads and wallet changes do not', async () => {
  const { readHomeInviteResponse, clearHomeInviteRead } = await import('../src/lib/homeInviteClientRead.ts');
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ invites: [] }), { status: 200 }); };
  try {
    const [a,b] = await Promise.all([readHomeInviteResponse('0xaaa', true), readHomeInviteResponse('0xAAA', true)]);
    assert.deepEqual(await a.json(), { invites: [] });
    assert.deepEqual(await b.json(), { invites: [] });
    assert.equal(calls, 1);
    await readHomeInviteResponse('0xaaa', true);
    assert.equal(calls, 1);
    await readHomeInviteResponse('0xaaa');
    assert.equal(calls, 2);
    await readHomeInviteResponse('0xaaa', true);
    await readHomeInviteResponse('0xbbb', true);
    assert.equal(calls, 4);
    clearHomeInviteRead();
    await readHomeInviteResponse('0xbbb', true);
    assert.equal(calls, 5);
  } finally { clearHomeInviteRead(); globalThis.fetch = originalFetch; }
});

test('failed passive invite responses are never reused', async () => {
  const { readHomeInviteResponse, clearHomeInviteRead } = await import('../src/lib/homeInviteClientRead.ts');
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}', { status: 503 }); };
  try {
    assert.equal((await readHomeInviteResponse('0xaaa', true)).status, 503);
    assert.equal((await readHomeInviteResponse('0xaaa', true)).status, 503);
    assert.equal(calls, 2);
  } finally { clearHomeInviteRead(); globalThis.fetch = originalFetch; }
});


test('a pending passive read cannot survive session invalidation or replace a fresh read', async () => {
  const { readHomeInviteResponse, clearHomeInviteRead } = await import('../src/lib/homeInviteClientRead.ts');
  const originalFetch = globalThis.fetch;
  let finish;
  globalThis.fetch = () => new Promise(resolve => { finish = resolve; });
  try {
    const request = readHomeInviteResponse('0xaaa', true);
    clearHomeInviteRead();
    finish(new Response('{}', { status: 200 }));
    await assert.rejects(request, /superseded/);
  } finally { clearHomeInviteRead(); globalThis.fetch = originalFetch; }
});

test('Home and Network reuse the same authenticated raw slot reader without persisting the canary marker', async () => {
  const [home, cache, loader] = await Promise.all([
    readFile(new URL('../src/components/HomeClient.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/lib/networkInviteSlotsClientCache.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/hooks/useHomeStartupLoader.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(home, /readNetworkInviteSlotPayload\(requestWallet\)/);
  assert.match(cache, /readNetworkInviteSlotPayload\(wallet, force\)/);
  assert.match(cache, /if \(rawRead !== entry\) throw/);
  assert.match(loader, /quiet && passive && !manualRetry/);
  assert.match(loader, /lastVerifiedLinkRef.current = null/);
  assert.match(loader, /copyRef.current = t/);
});
