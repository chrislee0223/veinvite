import { NextRequest, NextResponse } from 'next/server';

import {
  enforceRateLimits,
} from '@/lib/rateLimitServer';
import {
  createCode,
  normalizeAddress,
} from '@/lib/serverStore';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { readMissionAttemptDisplays, applyAttemptDisplay } from '@/lib/rewards/missionAutoResetDisplay';
import { exactWeiFromDb } from '@/lib/rewards/exactWei';
import {
  validateDisplayXPromotionSplit,
  type XPromotionRewardType,
} from '@/lib/rewards/rewardXPromotionPolicy';
import {
  requireWalletSession,
  WalletAuthenticationError,
} from '@/lib/walletAuthServer';
import type {
  InviteRecord,
  InviteStatus,
  RewardEligibility,
  RewardQueueStatus,
  SybilStatus,
} from '@/lib/types';

type InvitationRow = {
  invite_code: string;
  inviter_wallet: string;
  invitee_wallet: string | null;
  status: InviteStatus;
  reward_status: RewardEligibility;
  created_at: string;
  updated_at: string;
  eligibility_check_id: string | number | null;
  activation_network: string | null;
  apps_completed: number | null;
  vot3_converted: boolean | null;
  vote_completed: boolean | null;
  invite_slot: number;
  slot_released_at: string | null;
  /** Set when the mission restarted: the friend may still finish, but holds no place. */
  seat_freed_at: string | null;
  sybil_status: SybilStatus;
  referral_link_id: string | null;
};

type RewardQueueRow = {
  invite_code: string;
  status: RewardQueueStatus;
  claim_requested_at: string | null;
  reserved_amount_wei: string | null;
  reserved_at: string | null;
  reservation_basis: Record<string, unknown> | null;
};

type RewardXPromotionSplitRow = {
  invite_code: string;
  mode: string;
  policy_version: string;
  reservation_amount_wei: string;
  base_amount_wei: string;
  promotion_amount_wei: string;
};

const invitationColumns = `
  invite_code,
  inviter_wallet,
  invitee_wallet,
  status,
  reward_status,
  created_at,
  updated_at,
  eligibility_check_id,
  activation_network,
  apps_completed,
  vot3_converted,
  vote_completed,
  invite_slot,
  slot_released_at,
  seat_freed_at,
  sybil_status,
  referral_link_id
` as const;

const activeInviteStatuses: InviteStatus[] = [
  'PENDING_ACCEPTANCE',
  'ACTIVATING',
  'UNDER_REVIEW',
  'COMPLETED',
];

function toInvitationRows(value: unknown): InvitationRow[] {
  return Array.isArray(value) ? (value as InvitationRow[]) : [];
}

function toInvitationRow(value: unknown): InvitationRow | null {
  if (value === null || typeof value !== 'object') return null;
  return value as InvitationRow;
}

function toInviteRecord(
  row: InvitationRow,
  rewardQueue?: RewardQueueRow,
  promotionSplit?: RewardXPromotionSplitRow,
  promotionLookupAvailable = false,
  policyCutoverAt: string | null = null,
  policySunsetAt: string | null = null,
): InviteRecord {
  const reservedAmountWei =
    exactWeiFromDb(rewardQueue?.reserved_amount_wei);
  let claimAmountWei: string | null =
    promotionLookupAvailable
      ? reservedAmountWei
      : null;
  let promotionAmountWei: string | null = null;
  let promotionRewardType: XPromotionRewardType | null = null;

  // A new-policy referral must never expose a gross payout if its
  // mandatory 90/10 split is absent or delayed.
  if (
    promotionLookupAvailable &&
    reservedAmountWei &&
    policyCutoverAt &&
    Date.parse(row.created_at) >= Date.parse(policyCutoverAt) &&
    (!policySunsetAt || Date.parse(row.created_at) < Date.parse(policySunsetAt)) &&
    !promotionSplit
  ) {
    throw new Error('REWARD_X_V3_LIVE_SPLIT_MISSING');
  }

  if (promotionSplit?.mode === 'LIVE') {
    const splitReservationWei =
      exactWeiFromDb(promotionSplit.reservation_amount_wei);
    const baseAmountWei =
      exactWeiFromDb(promotionSplit.base_amount_wei);
    const splitPromotionWei =
      exactWeiFromDb(promotionSplit.promotion_amount_wei);

    const verifiedPolicy = validateDisplayXPromotionSplit({
      policyVersion: promotionSplit.policy_version,
      grossWei: reservedAmountWei,
      baseWei: baseAmountWei,
      promotionWei: splitPromotionWei,
    });
    if (
      !reservedAmountWei ||
      splitReservationWei !== reservedAmountWei ||
      !verifiedPolicy
    ) {
      throw new Error(
        `Invalid LIVE X promotion split for ${row.invite_code}.`,
      );
    }

    claimAmountWei = baseAmountWei;
    promotionAmountWei = splitPromotionWei;
    promotionRewardType = verifiedPolicy;
  }

  return {
    code: row.invite_code,
    inviterAddress: row.inviter_wallet,
    ...(row.invitee_wallet ? { inviteeAddress: row.invitee_wallet } : {}),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    rewardEligibility: row.reward_status,
    appsCompleted: Math.max(0, Math.min(3, row.apps_completed ?? 0)),
    vot3Converted: row.vot3_converted ?? false,
    voteCompleted: row.vote_completed ?? false,
    inviteSlot: row.invite_slot === 2 ? 2 : 1,
    ...(row.slot_released_at ? { slotReleasedAt: row.slot_released_at } : {}),
    ...(row.seat_freed_at ? { seatFreedAt: row.seat_freed_at } : {}),
    sybilStatus: row.sybil_status,
    ...(row.referral_link_id ? { referralLinkId: row.referral_link_id } : {}),
    ...(rewardQueue ? { rewardQueueStatus: rewardQueue.status } : {}),
    ...(rewardQueue?.claim_requested_at
      ? { rewardClaimRequestedAt: rewardQueue.claim_requested_at }
      : {}),
    ...(reservedAmountWei
      ? { rewardReservedAmountWei: reservedAmountWei }
      : {}),
    ...(claimAmountWei
      ? { rewardClaimAmountWei: claimAmountWei }
      : {}),
    ...(promotionAmountWei !== null
      ? { rewardPromotionAmountWei: promotionAmountWei }
      : {}),
    ...(promotionRewardType
      ? { rewardPromotionType: promotionRewardType }
      : {}),
    ...(rewardQueue?.reserved_at
      ? { rewardReservedAt: rewardQueue.reserved_at }
      : {}),
    ...(typeof rewardQueue?.reservation_basis?.recoveryOffsetWei === 'string' &&
      /^\\d+$/u.test(rewardQueue.reservation_basis.recoveryOffsetWei) &&
      BigInt(rewardQueue.reservation_basis.recoveryOffsetWei) > 0n
      ? {
          rewardRecoveryOffsetWei:
            rewardQueue.reservation_basis.recoveryOffsetWei,
        }
      : {}),
  };
}

function walletAuthResponse(error: unknown): NextResponse | null {
  if (!(error instanceof WalletAuthenticationError)) return null;
  return NextResponse.json(
    { error: error.message },
    {
      status: error.status,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}

function hasEntryProof(invitation: InvitationRow): boolean {
  return (
    invitation.eligibility_check_id !== null &&
    Boolean(invitation.activation_network)
  );
}

function isCurrentActiveInvite(invitation: InvitationRow): boolean {
  if (invitation.seat_freed_at) return false;
  if (invitation.sybil_status === 'BLOCKED') return false;
  if (invitation.status === 'PENDING_ACCEPTANCE') return true;
  if (
    invitation.status === 'ACTIVATING' ||
    invitation.status === 'UNDER_REVIEW'
  ) {
    return hasEntryProof(invitation);
  }
  if (invitation.status === 'COMPLETED') {
    return (
      hasEntryProof(invitation) &&
      invitation.slot_released_at === null
    );
  }
  return false;
}

function isUserVisibleInvite(invitation: InvitationRow): boolean {
  if (
    invitation.status === 'ACTIVATING' ||
    invitation.status === 'UNDER_REVIEW' ||
    invitation.status === 'COMPLETED'
  ) {
    return hasEntryProof(invitation);
  }
  return true;
}

async function loadActiveInvite(
  inviterAddress: string,
): Promise<{ invitation: InvitationRow | null; error: unknown | null }> {
  const { data, error } = await supabaseAdmin
    .from('invitations')
    .select(invitationColumns)
    .eq('inviter_wallet', inviterAddress)
    .in('status', activeInviteStatuses)
    .order('created_at', { ascending: false });

  return {
    invitation: toInvitationRows(data).find(isCurrentActiveInvite) ?? null,
    error: error ?? null,
  };
}

function activeInviteConflict(invitation: InvitationRow) {
  return NextResponse.json(
    {
      error: 'A legacy one-time invitation is already active.',
      invite: toInviteRecord(invitation),
    },
    { status: 409 },
  );
}

export async function GET(request: NextRequest) {
  const inviterAddress = request.nextUrl.searchParams.get('inviter');
  if (!inviterAddress) {
    return NextResponse.json(
      { error: 'inviter query parameter is required' },
      { status: 400 },
    );
  }

  const normalized = normalizeAddress(inviterAddress);

  try {
    await requireWalletSession({ request, expectedWallet: normalized });
  } catch (error) {
    const response = walletAuthResponse(error);
    if (response) return response;
    console.error('Failed to validate inviter wallet session:', error);
    return NextResponse.json(
      { error: 'Failed to validate wallet verification.' },
      { status: 500 },
    );
  }

  const { data, error } = await supabaseAdmin
    .from('invitations')
    .select(invitationColumns)
    .eq('inviter_wallet', normalized)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to load invitations:', error);
    return NextResponse.json(
      { error: 'Failed to load invitations.' },
      { status: 500 },
    );
  }

  const visibleRows = toInvitationRows(data).filter(isUserVisibleInvite);
  let invitationRows: InvitationRow[];
  try {
    const attempts = await readMissionAttemptDisplays(visibleRows);
    invitationRows = visibleRows.map(row => applyAttemptDisplay(row, attempts.get(row.invite_code)));
  } catch (error) {
    console.error('Failed to load effective mission progress:', error);
    return NextResponse.json({ error: 'Failed to load invitation progress.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const inviteCodes = invitationRows.map((invitation) => invitation.invite_code);
  const [queueResult, promotionResult, policyConfigResult] = inviteCodes.length > 0
    ? await Promise.all([
        supabaseAdmin
          .from('reward_queue_entries')
          .select(
            'invite_code, status, claim_requested_at, reserved_amount_wei::text, reserved_at, reservation_basis',
          )
          .in('invite_code', inviteCodes),
        supabaseAdmin
          .from('reward_x_promotion_splits')
          .select(
            'invite_code, mode, policy_version, reservation_amount_wei::text, base_amount_wei::text, promotion_amount_wei::text',
          )
          .in('invite_code', inviteCodes)
          .eq('mode', 'LIVE'),
        supabaseAdmin
          .from('reward_runtime_config')
          .select('reward_x_promotion_v3_cutover_at,reward_x_promotion_v3_sunset_at')
          .eq('id', 1)
          .single(),
      ])
    : [
        { data: [] as RewardQueueRow[], error: null },
        { data: [] as RewardXPromotionSplitRow[], error: null },
        { data: { reward_x_promotion_v3_cutover_at: null, reward_x_promotion_v3_sunset_at: null }, error: null },
      ];

  if (queueResult.error) {
    console.error('Failed to load invitation reward claims:', queueResult.error);
    return NextResponse.json(
      { error: 'Failed to load invitation reward status.' },
      { status: 500 },
    );
  }
  const promotionLookupAvailable =
    promotionResult.error === null && policyConfigResult.error === null;
  const policyCutoverAt =
    promotionLookupAvailable
      ? policyConfigResult.data?.reward_x_promotion_v3_cutover_at ?? null
      : null;
  const policySunsetAt =
    promotionLookupAvailable
      ? policyConfigResult.data?.reward_x_promotion_v3_sunset_at ?? null
      : null;
  if (policyConfigResult.error) {
    console.warn('Reward policy display lookup unavailable:', policyConfigResult.error);
  }

  if (promotionResult.error) {
    // X promotion display enrichment is intentionally fail-soft. Core invite
    // and Claim availability must not disappear because this optional read
    // failed. The UI receives no resolved immediate-claim amount and must not
    // guess one from the immutable maximum-total reservation.
    console.warn(
      'Invitation X promotion display enrichment unavailable:',
      promotionResult.error,
    );
  }

  const rewardQueueByInvite = new Map<string, RewardQueueRow>(
    ((queueResult.data ?? []) as RewardQueueRow[]).map((entry) => [
      entry.invite_code,
      entry,
    ]),
  );
  const promotionRows: RewardXPromotionSplitRow[] =
    promotionLookupAvailable
      ? (promotionResult.data ?? []) as RewardXPromotionSplitRow[]
      : [];
  const promotionSplitByInvite =
    new Map<string, RewardXPromotionSplitRow>(
      promotionRows.map(
        (entry) => [entry.invite_code, entry],
      ),
    );

  // A corrupt optional LIVE split must never hide other invitations.
  // Do not expose an unverified Claim amount or a claimable queue status
  // for the affected item. The immutable reservation and payout ledger stay
  // untouched and can be repaired independently after operator review.
  const invites: InviteRecord[] = invitationRows.map((invitation) => {
    try {
      return toInviteRecord(
        invitation,
        rewardQueueByInvite.get(invitation.invite_code),
        promotionSplitByInvite.get(invitation.invite_code),
        promotionLookupAvailable,
        policyCutoverAt,
        policySunsetAt,
      );
    } catch (rewardError) {
      console.error(
        'Invalid LIVE X promotion split in invitation reward display:',
        { inviteCode: invitation.invite_code, error: rewardError },
      );
      // A corrupt optional X split must not hide an already requested
      // transfer. Preserve only the immutable reservation and queue status;
      // never guess the claim/X split or expose an unverified Claim button.
      const queue = rewardQueueByInvite.get(invitation.invite_code);
      const base = toInviteRecord(invitation);
      const reserved = queue?.reserved_amount_wei;
      if (
        (queue?.status === 'QUEUED' || queue?.status === 'ASSIGNED') &&
        typeof reserved === 'string' &&
        /^\d+$/u.test(reserved) &&
        BigInt(reserved) > 0n
      ) {
        return {
          ...base,
          rewardQueueStatus: queue.status,
          rewardReservedAmountWei: reserved,
          ...(queue.claim_requested_at
            ? { rewardClaimRequestedAt: queue.claim_requested_at }
            : {}),
        };
      }
      return base;
    }
  });

  return NextResponse.json(
    { invites },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

// Legacy one-time-link creation remains for backward compatibility with older
// clients. The main VeInvite UI uses /api/referral-links instead. Keeping this
// path intentionally one-at-a-time avoids changing the semantics of already
// distributed /i/<code> links while the database safely supports two v2 slots.
export async function POST(request: NextRequest) {
  let body: { inviterAddress?: string };
  try {
    body = (await request.json()) as { inviterAddress?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!body.inviterAddress) {
    return NextResponse.json({ error: 'inviterAddress is required' }, { status: 400 });
  }

  const inviterAddress = normalizeAddress(body.inviterAddress);

  try {
    await requireWalletSession({ request, expectedWallet: inviterAddress });
  } catch (error) {
    const response = walletAuthResponse(error);
    if (response) return response;
    console.error('Failed to validate inviter wallet session:', error);
    return NextResponse.json(
      { error: 'Failed to validate wallet verification.' },
      { status: 500 },
    );
  }

  const rateLimitResponse = await enforceRateLimits([
    {
      scope: 'invite_create_wallet',
      subject: inviterAddress,
      limit: 6,
      windowSeconds: 60,
    },
  ]);
  if (rateLimitResponse) return rateLimitResponse;

  const activeCheck = await loadActiveInvite(inviterAddress);
  if (activeCheck.error) {
    console.error('Failed to check active invitation:', activeCheck.error);
    return NextResponse.json(
      { error: 'Failed to check active invitation.' },
      { status: 500 },
    );
  }
  if (activeCheck.invitation) return activeInviteConflict(activeCheck.invitation);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = createCode();
    const { data, error } = await supabaseAdmin
      .from('invitations')
      .insert({
        invite_code: code,
        inviter_wallet: inviterAddress,
        status: 'PENDING_ACCEPTANCE',
        invite_slot: 1,
      })
      .select(invitationColumns)
      .single();

    const insertedRow = toInvitationRow(data);
    if (!error && insertedRow) {
      return NextResponse.json(
        { invite: toInviteRecord(insertedRow) },
        { status: 201 },
      );
    }

    if (error?.code === '23505') {
      const conflictCheck = await loadActiveInvite(inviterAddress);
      if (conflictCheck.error) {
        console.error(
          'Failed to resolve invitation uniqueness conflict:',
          conflictCheck.error,
        );
        return NextResponse.json(
          { error: 'Failed to resolve invitation conflict.' },
          { status: 500 },
        );
      }
      if (conflictCheck.invitation) {
        return activeInviteConflict(conflictCheck.invitation);
      }
      continue;
    }

    console.error('Failed to create invitation:', error);
    return NextResponse.json(
      { error: 'Failed to create invitation.' },
      { status: 500 },
    );
  }

  return NextResponse.json(
    { error: 'Failed to generate a unique invitation code.' },
    { status: 500 },
  );
}
