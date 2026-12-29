import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the last screen stays in place while a wallet connects or leaves', async () => {
  const [still, waiting, gate, consent, control] = await Promise.all([
    read('lib/screenStill.ts'),
    read('components/WaitingScreen.tsx'),
    read('components/WalletSessionGate.tsx'),
    read('components/LegalConsentGate.tsx'),
    read('components/WalletControl.tsx'),
  ]);
  // Both waiting surfaces share one component, with the brand when there is no copy.
  for (const source of [gate, consent]) {
    assert.match(source, /<WaitingScreen>\s*<Brand compact \/>\s*<\/WaitingScreen>/);
  }
  // The copy can never be pressed, focused or read out.
  assert.match(waiting, /\.inert = true/);
  assert.match(waiting, /className=\{styles\.still\} aria-hidden="true"/);
  // styled-jsx removes its rules with the component, so the copy carries them.
  assert.match(still, /style\[data-styled-jsx\]/);
  assert.match(still, /WALLET_CONNECT_INTENT_EVENT, captureScreenStill/);
  assert.match(control, /captureScreenStill\(\);[\s\S]*await clearWalletSession\(\)/);
});

test('a copy from one wallet never outlives its own transition', async () => {
  const [still, consent, control] = await Promise.all([
    read('lib/screenStill.ts'),
    read('components/LegalConsentGate.tsx'),
    read('components/WalletControl.tsx'),
  ]);
  assert.match(still, /STILL_TTL_MS = 2 \* 60_000/);
  assert.match(consent, /if \(state === 'accepted'\) clearScreenStill\(\)/);
  assert.match(control, /releaseCancelledWalletAuthenticationAfterDisconnect\(\);\s*clearScreenStill\(\)/);
});
