import { NextRequest, NextResponse } from 'next/server';

import { NETWORK_CANARY_INVITE_SLOTS } from '@/lib/networkCanaryFixture';

import {
  canUseNetworkSurface,
  isNetworkCanaryWallet,
} from '@/lib/networkRuntimeServer';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import { normalizeAddress } from '@/lib/serverStore';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { readMissionAttemptDisplays, applyAttemptDisplay } from '@/lib/rewards/missionAutoResetDisplay';
import {
  requireWalletSession,
  WalletAuthenticationError,
} from '@/lib/walletAuthServer';

type SlotRow = {
  invite_code: string;
  status: 'PENDING_ACCEPTANCE' | 'ACTIVATING' | 'UNDER_REVIEW' | 'COMPLETED' | 'CANCELLED';
  eligibility_check_id: string | number | null;
  activation_network: string | null;
  invitee_wallet: string | null;
  invite_slot: number;
  slot_released_at: string | null;
  /** Set when the mission restarted: the friend may still finish, but holds no place. */
  seat_freed_at: string | null;
  sybil_status: 'NOT_CHECKED' | 'CLEAR' | 'REVIEW' | 'BLOCKED';
  apps_completed: number | null;
  vot3_converted: boolean | null;
  vote_completed: boolean | null;
  created_at: string;
};

const ACTIVE_STATUSES: SlotRow['status'][] = [
  'PENDING_ACCEPTANCE',
  'ACTIVATING',
  'UNDER_REVIEW',
  'COMPLETED',
];

function authErrorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof WalletAuthenticationError)) return null;
  return NextResponse.json(
    { error: error.message },
    { status: error.status, headers: { 'Cache-Control': 'no-store' } },
  );
}

function hasEntryProof(row: SlotRow): boolean {
  return row.eligibility_check_id !== null && Boolean(row.activation_network);
}

function occupiesInviteSlot(row: SlotRow): boolean {
  if (row.seat_freed_at) return false;
  if (row.sybil_status === 'BLOCKED') return false;
  if (row.status === 'PENDING_ACCEPTANCE') return true;
  if (row.status === 'ACTIVATING' || row.status === 'UNDER_REVIEW') {
    return hasEntryProof(row);
  }
  if (row.status === 'COMPLETED') {
    return hasEntryProof(row) && row.slot_released_at === null;
  }
  return false;
}

function slotProgress(row: SlotRow) {
  const apps = Math.max(0, Math.min(3, row.apps_completed ?? 0));
  const completedSteps =
    apps +
    (row.vot3_converted ? 1 : 0) +
    (row.vote_completed ? 1 : 0);
  return {
    completedSteps,
    totalSteps: 5,
  };
}

export async function GET(request: NextRequest) {
  const walletParam = request.nextUrl.searchParams.get('wallet');
  if (!walletParam) {
    return NextResponse.json(
      { error: 'wallet query parameter is required' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let wallet: string;
  try {
    wallet = normalizeAddress(walletParam);
  } catch {
    return NextResponse.json(
      { error: 'Invalid wallet address.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    await requireWalletSession({ request, expectedWallet: wallet });
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return response;
    return NextResponse.json(
      { error: 'Failed to validate wallet verification.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Three small independent reads: asked for together, judged in the same order as before.
  const [rateLimitResponse, surfaceEnabled, canaryWallet] = await Promise.all([
    enforceRateLimits([
      {
        scope: 'network_slots_wallet',
        subject: wallet,
        limit: 90,
        windowSeconds: 60,
      },
    ]),
    canUseNetworkSurface('my', wallet),
    isNetworkCanaryWallet(wallet),
  ]);
  if (rateLimitResponse) return rateLimitResponse;

  if (!surfaceEnabled) {
    return NextResponse.json(
      { error: 'Network is temporarily unavailable.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Test-wallet-only visual states: 2/5 in progress and 5/5 completed.
  // This endpoint performs no test-data writes.
  if (canaryWallet) {
    return NextResponse.json(
      {
        availableSlots: 0,
        occupiedSlots: [1, 2],
        slots: NETWORK_CANARY_INVITE_SLOTS,
        canaryFixture: true,
      },
      {
        headers: {
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );
  }

  const { data, error } = await supabaseAdmin
    .from('invitations')
    .select(
      'invite_code, status, eligibility_check_id, activation_network, invitee_wallet, invite_slot, slot_released_at, seat_freed_at, sybil_status, apps_completed, vot3_converted, vote_completed, created_at',
    )
    .eq('inviter_wallet', wallet)
    .in('status', ACTIVE_STATUSES)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to load Network invite slots:', error);
    return NextResponse.json(
      { error: 'Failed to load invite slots.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const rows = (data ?? []) as SlotRow[];
  let effectiveRows: SlotRow[];
  try {
    const attempts = await readMissionAttemptDisplays(rows);
    effectiveRows = rows.map(row => applyAttemptDisplay(row, attempts.get(row.invite_code)));
  } catch (error) {
    console.error('Failed to load effective slot progress:', error);
    return NextResponse.json({ error: 'Failed to load invite progress.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const occupied = new Map<1 | 2, SlotRow>();
  for (const row of effectiveRows) {
    if (!occupiesInviteSlot(row)) continue;
    const slot = row.invite_slot === 2 ? 2 : 1;
    if (!occupied.has(slot)) occupied.set(slot, row);
  }

  const occupiedSlots = Array.from(occupied.keys()).sort((a, b) => a - b);
  const slots = ([1, 2] as const).map((slot) => {
    const row = occupied.get(slot);
    if (!row) {
      return {
        slot,
        state: 'AVAILABLE' as const,
        inviteeWallet: null,
        completedSteps: 0,
        totalSteps: 5,
      };
    }

    const progress = slotProgress(row);
    return {
      slot,
      state: row.status === 'PENDING_ACCEPTANCE' ? 'PENDING' as const : 'IN_PROGRESS' as const,
      inviteeWallet: row.invitee_wallet,
      ...progress,
    };
  });

  return NextResponse.json(
    {
      availableSlots: Math.max(0, 2 - occupiedSlots.length),
      occupiedSlots,
      slots,
    },
    {
      headers: {
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}
