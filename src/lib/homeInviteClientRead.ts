'use client';

// Only passive reads may share a short-lived successful response. A fresh
// read after a mutation, login or manual retry never joins an older request.
const PASSIVE_REUSE_MS = 2_000;
type Read = { wallet: string; promise: Promise<Response>; completedAt: number | null };
let passiveRead: Read | null = null;
let installed = false;

export function clearHomeInviteRead(): void {
  passiveRead = null;
}

function installInvalidation(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  for (const event of ['veinvite-wallet-session-cleared', 'veinvite-wallet-session-invalid', 'veinvite-wallet-session-ready', 'wallet_disconnected']) {
    window.addEventListener(event, clearHomeInviteRead);
  }
}

export async function readHomeInviteResponse(wallet: string, passive = false): Promise<Response> {
  installInvalidation();
  const key = wallet.toLowerCase();
  if (!passive || passiveRead?.wallet !== key) clearHomeInviteRead();
  const existing = passiveRead;
  if (passive && existing &&
      (existing.completedAt === null || Date.now() - existing.completedAt < PASSIVE_REUSE_MS)) {
    const response = await existing.promise;
    if (passiveRead !== existing && response.ok) throw new Error('Invite read superseded.');
    return response.clone();
  }
  const promise = fetch(`/api/invites?inviter=${encodeURIComponent(key)}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!passive) return promise;
  const entry: Read = { wallet: key, promise, completedAt: null };
  passiveRead = entry;
  try {
    const response = await promise;
    if (passiveRead !== entry && response.ok) throw new Error('Invite read superseded.');
    if (passiveRead === entry) {
      if (response.ok) entry.completedAt = Date.now();
      else clearHomeInviteRead();
    }
    return response.clone();
  } catch (error) {
    if (passiveRead === entry) clearHomeInviteRead();
    throw error;
  }
}
