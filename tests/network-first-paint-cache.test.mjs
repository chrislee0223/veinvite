import assert from 'node:assert/strict';
import test from 'node:test';

const wallet = `0x${'a'.repeat(40)}`;
const slots = [1, 2].map((slot) => ({
  slot, state: 'AVAILABLE', inviteeWallet: null, completedSteps: 0, totalSteps: 5,
}));

test('Network opens with the last known slots and network, which are never taken for fresh ones', async (t) => {
  const slotCache = await import('../src/lib/networkInviteSlotsClientCache.ts');
  const rootCache = await import('../src/lib/networkRootClientCache.ts');
  const root = {
    rootWallet: wallet, focusWallet: wallet, focusDepth: 0, invitedBy: null, breadcrumb: [wallet],
    summary: { network: 0, direct: 0, qualified: 0, depth: 0 },
    children: [], searchResults: [], depthLimitReached: false,
  };
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  slotCache.rememberNetworkInviteSlots(wallet, slots);
  rootCache.rememberNetworkRoot(wallet, root);

  t.mock.timers.tick(5 * 60_000);
  assert.equal(slotCache.getCachedNetworkInviteSlots(wallet), null);
  assert.equal(rootCache.getCachedNetworkRoot(wallet), null);
  assert.deepEqual(slotCache.getLastKnownNetworkInviteSlots(wallet), slots);
  assert.deepEqual(rootCache.getLastKnownNetworkRoot(wallet), root);
  assert.equal(rootCache.getLastKnownNetworkRoot(`0x${'b'.repeat(40)}`), null);

  t.mock.timers.tick(30 * 60_000);
  assert.equal(slotCache.getLastKnownNetworkInviteSlots(wallet), null);
  assert.equal(rootCache.getLastKnownNetworkRoot(wallet), null);

  rootCache.rememberNetworkRoot(wallet, root);
  rootCache.invalidateNetworkRootCache(wallet);
  assert.equal(rootCache.getLastKnownNetworkRoot(wallet), null);
});

test('opening Network joins the slot read Home already started instead of waiting for a second one', async (t) => {
  const { joinNetworkInviteSlotRead, readNetworkInviteSlotPayload } =
    await import('../src/lib/networkInviteSlotsClientCache.ts');
  let answer;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', () => {
    calls += 1;
    return new Promise((resolve) => { answer = resolve; });
  });
  assert.equal(await joinNetworkInviteSlotRead(wallet), null);
  assert.equal(calls, 0);
  const home = readNetworkInviteSlotPayload(wallet, true);
  const joined = joinNetworkInviteSlotRead(wallet);
  answer(new Response(JSON.stringify({ slots })));
  assert.deepEqual(await joined, slots);
  await home;
  assert.equal(calls, 1);
});
