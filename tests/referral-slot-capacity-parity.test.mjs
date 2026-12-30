import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [ownerApi, claimApi, legacyInviteApi, publicNetworkApi, networkSlotsApi, home, seatSql] = await Promise.all([
  readFile(new URL('../src/app/api/referral-links/route.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/app/api/referral-links/[key]/claim/route.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/app/api/invites/route.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/app/api/network/public/route.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/app/api/network/slots/route.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/components/HomeClient.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../docs/staged-sql/20261230_free_seat_on_mission_restart_v1.sql', import.meta.url), 'utf8'),
]);

function assertReservationAwareCapacity(source, label) {
  assert.match(
    source,
    /slot_released_at:\s*string\s*\|\s*null/i,
    `${label} must read the slot release marker`,
  );
  assert.match(
    source,
    /\.select\('[^']*slot_released_at[^']*'\)/i,
    `${label} must select slot_released_at`,
  );
  assert.match(
    source,
    /\.in\('status',\s*\[[^\]]*'COMPLETED'[^\]]*\]\)/i,
    `${label} must include COMPLETED invitations in capacity reads`,
  );
  assert.match(
    source,
    /invitation\.status === 'COMPLETED'[\s\S]*invitation\.slot_released_at === null/i,
    `${label} must hold a completed slot until reward reservation releases it`,
  );
}

test('owner slot availability stays aligned with the database reservation-release rule', () => {
  assertReservationAwareCapacity(ownerApi, 'owner API');
});

test('claim capacity precheck stays aligned with the database reservation-release rule', () => {
  assertReservationAwareCapacity(claimApi, 'claim API');
});

test('legacy one-time creation treats an unreleased completed slot as active', () => {
  assert.match(
    legacyInviteApi,
    /const activeInviteStatuses:[\s\S]*'COMPLETED'/i,
    'legacy invite lookup must include completed invitations',
  );
  assert.match(
    legacyInviteApi,
    /invitation\.status === 'COMPLETED'[\s\S]*hasEntryProof\(invitation\)[\s\S]*invitation\.slot_released_at === null/i,
    'legacy invite creation must return a conflict while a completed slot is held for reward reservation',
  );
});


test('public Network slot state keeps the same reservation-release capacity rule', () => {
  assert.match(publicNetworkApi, /slot_released_at:\s*string\s*\|\s*null/i);
  assert.match(publicNetworkApi, /PUBLIC_SLOT_ACTIVE_STATUSES[\s\S]*'COMPLETED'/i);
  assert.match(publicNetworkApi, /return publicSlotHasEntryProof\(row\) && row\.slot_released_at === null/i);
  assert.match(publicNetworkApi, /row\.sybil_status === 'BLOCKED'/i);
  assert.match(publicNetworkApi, /const occupied = new Map<1 \| 2, PublicInviteSlotRow>/i);
  assert.match(publicNetworkApi, /if \(!row\) return \{ slot, state: 'AVAILABLE' \}/i);
  assert.match(publicNetworkApi, /row\.status === 'PENDING_ACCEPTANCE' \? 'PENDING' : 'IN_PROGRESS'/i);
});

test('a friend whose mission restarted holds no place, in the app and in the database', () => {
  for (const [label, source] of Object.entries({
    ownerApi, claimApi, legacyInviteApi, publicNetworkApi, networkSlotsApi,
  })) {
    assert.match(source, /\n\s+seat_freed_at: string \| null;/, `${label} must read seat_freed_at`);
    assert.match(source, /if \(\w+\.seat_freed_at\) return false;/, `${label} must not count a freed place`);
    assert.ok(source.match(/seat_freed_at/g).length >= 3, `${label} must also select seat_freed_at`);
  }
  assert.match(home, /invite\.sybilStatus === 'BLOCKED' \|\| invite\.seatFreedAt/);
  assert.match(seatSql, /create unique index invitations_one_active_per_inviter_slot[\s\S]*?where seat_freed_at is null/);
  assert.match(seatSql, /after insert on reward_admission_bridge\.mission_retry_attempts_v1/);
});
