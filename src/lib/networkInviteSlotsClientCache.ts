'use client';

export type NetworkInviteSlotState = {
  slot: 1 | 2;
  state: 'AVAILABLE' | 'PENDING' | 'IN_PROGRESS';
  inviteeWallet: string | null;
  completedSteps: number;
  totalSteps: number;
};

type StoredInviteSlots = {
  wallet: string;
  savedAt: number;
  slots: NetworkInviteSlotState[];
};

const SESSION_TTL_MS = 10_000;
// How long the last known slots may open the Network screen while it re-reads them.
const LAST_KNOWN_TTL_MS = 30 * 60_000;
const SLOT_READ_TIMEOUT_MS = 5_000;
const STORAGE_KEY = 'veinvite_network_invite_slots_v1';
const memory = new Map<string, StoredInviteSlots>();
const inFlight = new Map<string, Promise<NetworkInviteSlotState[]>>();
// The owner-only canary marker is deliberately memory-only, never persisted.
type SlotPayload = { slots: unknown; canaryFixture?: unknown };
let rawRead: { wallet: string; promise: Promise<SlotPayload>; completedAt: number | null } | null = null;
let rawListenersInstalled = false;
function clearRawRead() {
  rawRead = null;
  // A superseded or failed raw request must not be reachable via the
  // normalized warmup entry (including an A → B → A wallet handoff).
  inFlight.clear();
}
function installRawInvalidation() {
  if (rawListenersInstalled || typeof window === 'undefined') return;
  rawListenersInstalled = true;
  for (const event of ['veinvite-wallet-session-cleared', 'veinvite-wallet-session-invalid', 'veinvite-wallet-session-ready', 'wallet_disconnected']) window.addEventListener(event, clearRawRead);
}

function walletKey(wallet: string): string {
  return wallet.trim().toLowerCase();
}

function isValidWallet(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value);
}

function normalizeSlot(value: unknown): NetworkInviteSlotState | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<NetworkInviteSlotState>;
  const slot = candidate.slot === 1 || candidate.slot === 2
    ? candidate.slot
    : null;
  const state =
    candidate.state === 'AVAILABLE' ||
    candidate.state === 'PENDING' ||
    candidate.state === 'IN_PROGRESS'
      ? candidate.state
      : null;

  if (!slot || !state) return null;

  const inviteeWallet =
    candidate.inviteeWallet === null
      ? null
      : isValidWallet(candidate.inviteeWallet)
        ? candidate.inviteeWallet
        : null;

  const completedSteps = Math.max(
    0,
    Math.min(5, Math.trunc(Number(candidate.completedSteps ?? 0))),
  );
  const totalSteps = Math.max(
    1,
    Math.min(5, Math.trunc(Number(candidate.totalSteps ?? 5))),
  );

  return {
    slot,
    state,
    inviteeWallet,
    completedSteps,
    totalSteps,
  };
}

function normalizeSlots(value: unknown): NetworkInviteSlotState[] | null {
  if (!Array.isArray(value)) return null;
  const slots = value
    .map(normalizeSlot)
    .filter((slot): slot is NetworkInviteSlotState => Boolean(slot))
    .sort((left, right) => left.slot - right.slot);

  if (
    slots.length !== 2 ||
    slots[0]?.slot !== 1 ||
    slots[1]?.slot !== 2
  ) {
    return null;
  }

  return slots;
}

function readSession(wallet: string): StoredInviteSlots | null {
  if (typeof window === 'undefined') return null;
  const key = walletKey(wallet);

  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, StoredInviteSlots>;
    const entry = parsed[key];
    const slots = normalizeSlots(entry?.slots);

    if (
      !entry ||
      walletKey(entry.wallet) !== key ||
      typeof entry.savedAt !== 'number' ||
      Date.now() - entry.savedAt > SESSION_TTL_MS ||
      !slots
    ) {
      if (entry) {
        delete parsed[key];
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      }
      return null;
    }

    const normalized = {
      wallet: key,
      savedAt: entry.savedAt,
      slots,
    };
    memory.set(key, normalized);
    return normalized;
  } catch {
    return null;
  }
}

export function getCachedNetworkInviteSlots(
  wallet: string | null,
): NetworkInviteSlotState[] | null {
  if (!wallet) return null;
  const key = walletKey(wallet);
  const cached = memory.get(key);
  if (cached && Date.now() - cached.savedAt <= SESSION_TTL_MS) {
    return cached.slots.map((slot) => ({ ...slot }));
  }
  const entry = readSession(wallet);
  return entry ? entry.slots.map((slot) => ({ ...slot })) : null;
}

/** For the first paint only: the caller must always re-read the slots. */
export function getLastKnownNetworkInviteSlots(
  wallet: string | null,
): NetworkInviteSlotState[] | null {
  if (!wallet) return null;
  const cached = memory.get(walletKey(wallet));
  if (cached && Date.now() - cached.savedAt <= LAST_KNOWN_TTL_MS) {
    return cached.slots.map((slot) => ({ ...slot }));
  }
  return getCachedNetworkInviteSlots(wallet);
}

/** The read already on its way for this wallet, if any; never starts one. */
export async function joinNetworkInviteSlotRead(
  wallet: string,
): Promise<NetworkInviteSlotState[] | null> {
  const pending = rawRead;
  if (!pending || pending.wallet !== walletKey(wallet) || pending.completedAt !== null) return null;
  const payload = await pending.promise.catch(() => null);
  return rawRead === pending && payload ? normalizeSlots(payload.slots) : null;
}

export function rememberNetworkInviteSlots(
  wallet: string,
  slots: NetworkInviteSlotState[],
): void {
  const normalized = normalizeSlots(slots);
  if (!normalized) return;

  const key = walletKey(wallet);
  const entry: StoredInviteSlots = {
    wallet: key,
    savedAt: Date.now(),
    slots: normalized,
  };
  memory.set(key, entry);

  if (typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw
      ? (JSON.parse(raw) as Record<string, StoredInviteSlots>)
      : {};
    parsed[key] = entry;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Slot persistence only smooths first paint; live refresh remains authoritative.
  }
}

async function fetchInviteSlotPayload(wallet: string, signal: AbortSignal): Promise<SlotPayload> {
  const response = await fetch(
    `/api/network/slots?wallet=${encodeURIComponent(wallet)}`,
    {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    },
  );
  const payload = await response.json().catch(() => null) as
    | { slots?: unknown; error?: unknown; canaryFixture?: unknown }
    | null;

  if (!response.ok) {
    throw new Error(
      payload && typeof payload.error === 'string'
        ? payload.error
        : 'Failed to warm Network invite slots.',
    );
  }

  const slots = normalizeSlots(payload?.slots);
  if (!slots) {
    throw new Error('Network invite slot warmup response was incomplete.');
  }

  return { slots: payload?.slots, canaryFixture: payload?.canaryFixture };
}

// Bound the whole read, including a stalled response body. Abort transport
// on expiry and settle the shared promise even if a transport ignores abort.
async function fetchBoundedInviteSlotPayload(wallet: string): Promise<SlotPayload> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new Error('Network invite slot read timed out.'));
      controller.abort();
    }, SLOT_READ_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      fetchInviteSlotPayload(wallet, controller.signal),
      deadline,
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

// Home's canary projection needs the actual authenticated marker, while the
// Network view consumes normalized slots. Share only the live owner response.
export async function readNetworkInviteSlotPayload(wallet: string, force = false): Promise<SlotPayload> {
  installRawInvalidation();
  const key = walletKey(wallet);
  if (rawRead?.wallet !== key) clearRawRead();
  const existing = rawRead;
  if (existing && (existing.completedAt === null || (!force && Date.now() - existing.completedAt <= SESSION_TTL_MS))) {
    const result = await existing.promise;
    if (rawRead !== existing) throw new Error('Network slot request superseded.');
    return result;
  }
  const promise = fetchBoundedInviteSlotPayload(wallet);
  const entry = { wallet: key, promise, completedAt: null as number | null };
  rawRead = entry;
  try {
    const result = await promise;
    if (rawRead !== entry) throw new Error('Network slot request superseded.');
    const slots = normalizeSlots(result.slots);
    if (!slots) throw new Error('Network invite slot warmup response was incomplete.');
    rememberNetworkInviteSlots(wallet, slots);
    entry.completedAt = Date.now();
    return result;
  } catch (error) {
    if (rawRead === entry) clearRawRead();
    throw error;
  }
}

async function fetchInviteSlots(wallet: string, force: boolean): Promise<NetworkInviteSlotState[]> {
  const payload = await readNetworkInviteSlotPayload(wallet, force);
  const slots = normalizeSlots(payload.slots);
  if (!slots) throw new Error('Network invite slot warmup response was incomplete.');
  return slots;
}

export async function prefetchNetworkInviteSlots(
  wallet: string,
  { force = false }: { force?: boolean } = {},
): Promise<NetworkInviteSlotState[]> {
  const key = walletKey(wallet);
  if (!force) {
    const cached = getCachedNetworkInviteSlots(wallet);
    if (cached) return cached;
  }

  const existing = inFlight.get(key);
  if (existing) return existing;

  const request = fetchInviteSlots(wallet, force)
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });

  inFlight.set(key, request);
  return request;
}
