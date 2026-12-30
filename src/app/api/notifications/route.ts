import {
  NextRequest,
  NextResponse,
} from 'next/server';

import type {
  InviteNotificationSource,
  PaidRewardEvidence,
} from '@/lib/notifications/inviteNotificationState';
import {
  deriveUnreadInviteNotificationV2,
  sortUnreadInviteNotificationsV2,
  type InviteNotificationPayloadV2,
  type InviteNotificationReadStateV2,
  type RewardReadyEvidence,
} from '@/lib/notifications/inviteNotificationStateV2';
import {
  readsCurrentAttempt,
  withCurrentAttempt,
  withoutProgress,
} from '@/lib/notifications/currentAttemptProgress';
import { readMissionAttemptDisplays } from '@/lib/rewards/missionAutoResetDisplay';
import { supabaseAdmin } from '@/lib/supabaseServer';
import {
  requireWalletSession,
  WalletAuthenticationError,
} from '@/lib/walletAuthServer';

const INVITE_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{7}$/;
const MAX_ACKNOWLEDGEMENTS = 10;

const invitationColumns = `
  invite_code,
  invitee_wallet,
  status,
  updated_at,
  activated_at,
  apps_completed,
  apps_completed_at,
  vot3_converted,
  vot3_converted_at,
  vote_completed,
  vote_completed_at,
  reward_status,
  sybil_status,
  eligibility_check_id,
  activation_network,
  ineligibility_check_id,
  ineligible_at,
  slot_released_at
` as const;

type InvitationRow = InviteNotificationSource & {
  sybil_status: string;
  eligibility_check_id: string | number | null;
  activation_network: string | null;
};

type NotificationStateRow = {
  invite_code: string;
  highest_stage: number;
  dapp_progress_acknowledged: number;
  reward_ready_acknowledged_at: string | null;
};

type NotificationAcknowledgement = {
  inviteCode: string;
  stage: number;
  dappProgress: number | null;
  rewardReady: boolean;
};

type NotificationAcknowledgementRpcItem = {
  inviteCode: string;
  stage: number | null;
  dappProgress: number | null;
  rewardReady: boolean;
};

type LoadedNotificationSet = {
  notifications: InviteNotificationPayloadV2[];
  inviteeWalletByCode: Map<string, string | null>;
  readStateByCode: Map<string, InviteNotificationReadStateV2>;
};

function noStoreJson(body: unknown, init?: ResponseInit) {
  return NextResponse.json(body, {
    ...init,
    headers: {
      ...init?.headers,
      'Cache-Control': 'no-store',
    },
  });
}

function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;

  try {
    return new URL(origin).origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}

function walletAuthResponse(error: unknown): NextResponse | null {
  if (!(error instanceof WalletAuthenticationError)) return null;
  return noStoreJson(
    { error: error.message },
    { status: error.status },
  );
}

function userVisibleAcceptedInvite(invitation: InvitationRow): boolean {
  if (
    invitation.status === 'PENDING_ACCEPTANCE' ||
    invitation.status === 'CANCELLED'
  ) {
    return true;
  }

  return (
    invitation.eligibility_check_id !== null &&
    Boolean(invitation.activation_network)
  );
}

function defaultReadState(): InviteNotificationReadStateV2 {
  return {
    highestStage: 0,
    dappProgressAcknowledged: 0,
    rewardReadyAcknowledgedAt: null,
  };
}

async function loadPaidRewards(
  paidInviteCodes: string[],
): Promise<PaidRewardEvidence[]> {
  if (paidInviteCodes.length === 0) return [];

  const payoutResult = await supabaseAdmin
    .from('reward_payouts')
    .select(
      'invite_code, amount_wei::text, status, tx_id, paid_at',
    )
    .eq('status', 'PAID')
    .in('invite_code', paidInviteCodes);

  if (payoutResult.error) {
    throw new Error(
      `Notification reward evidence could not be loaded: ${payoutResult.error.message}`,
    );
  }

  return (payoutResult.data ?? []) as PaidRewardEvidence[];
}

// Only ELIGIBLE invitations can produce REWARD_READY. Avoid a queue-table
// request on ordinary progress/paid notification polls; preserve exact Wei.
async function loadRewardReadyEvidence(
  eligibleInviteCodes: string[],
): Promise<RewardReadyEvidence[]> {
  if (eligibleInviteCodes.length === 0) return [];
  const queueResult = await supabaseAdmin
    .from('reward_queue_entries')
    .select('invite_code, status, reserved_amount_wei::text, reserved_at')
    .in('invite_code', eligibleInviteCodes);
  if (queueResult.error) {
    throw new Error(
      `Notification reward reservation could not be loaded: ${queueResult.error.message}`,
    );
  }
  return (queueResult.data ?? []) as RewardReadyEvidence[];
}

// A restarted mission must not announce steps from an earlier try. If the
// current try cannot be read, stay silent about progress, but keep delivering
// reward and invitation notices.
async function withCurrentProgress(
  invitations: InvitationRow[],
): Promise<InvitationRow[]> {
  const open = invitations.filter(readsCurrentAttempt);
  if (open.length === 0) return invitations;

  try {
    const attempts = await readMissionAttemptDisplays(open);
    return invitations.map((invitation) =>
      withCurrentAttempt(invitation, attempts.get(invitation.invite_code)),
    );
  } catch (error) {
    console.error('Notification mission progress is unavailable:', error);
    return invitations.map(withoutProgress);
  }
}

async function loadUnreadNotifications(
  wallet: string,
): Promise<LoadedNotificationSet> {
  const invitationResult = await supabaseAdmin
    .from('invitations')
    .select(invitationColumns)
    .eq('inviter_wallet', wallet)
    .order('created_at', { ascending: false });

  if (invitationResult.error) {
    throw new Error(
      `Invitation notifications could not be loaded: ${invitationResult.error.message}`,
    );
  }

  const invitations = (
    (invitationResult.data ?? []) as InvitationRow[]
  ).filter(userVisibleAcceptedInvite);
  const inviteeWalletByCode = new Map<string, string | null>(
    invitations.map((invitation) => [
      invitation.invite_code,
      invitation.invitee_wallet?.toLowerCase() ?? null,
    ]),
  );
  const inviteCodes = invitations.map(
    (invitation) => invitation.invite_code,
  );

  if (inviteCodes.length === 0) {
    return {
      notifications: [],
      inviteeWalletByCode,
      readStateByCode: new Map(),
    };
  }

  const paidInviteCodes = invitations
    .filter((invitation) => invitation.reward_status === 'PAID')
    .map((invitation) => invitation.invite_code);

  const eligibleInviteCodes = invitations
    .filter((invitation) => invitation.reward_status === 'ELIGIBLE')
    .map((invitation) => invitation.invite_code);

  const [
    stateResult,
    rewardReadyEvidence,
    paidRewards,
    currentInvitations,
  ] = await Promise.all([
    supabaseAdmin
      .from('invite_notification_state')
      .select(
        'invite_code, highest_stage, dapp_progress_acknowledged, reward_ready_acknowledged_at',
      )
      .eq('inviter_wallet', wallet)
      .in('invite_code', inviteCodes),
    loadRewardReadyEvidence(eligibleInviteCodes),
    loadPaidRewards(paidInviteCodes),
    withCurrentProgress(invitations),
  ]);

  if (stateResult.error) {
    throw new Error(
      `Notification read state could not be loaded: ${stateResult.error.message}`,
    );
  }
  const stateByInvite = new Map<string, InviteNotificationReadStateV2>(
    ((stateResult.data ?? []) as NotificationStateRow[]).map((state) => [
      state.invite_code,
      {
        highestStage: Number(state.highest_stage) || 0,
        dappProgressAcknowledged:
          Number(state.dapp_progress_acknowledged) || 0,
        rewardReadyAcknowledgedAt:
          state.reward_ready_acknowledged_at,
      },
    ]),
  );
  const queueByInvite = new Map<string, RewardReadyEvidence>(
    rewardReadyEvidence.map((entry) => [
      entry.invite_code,
      entry,
    ]),
  );
  const paidByInvite = new Map<string, PaidRewardEvidence>(
    paidRewards.map((entry) => [entry.invite_code, entry]),
  );

  const unread = currentInvitations
    .map((invitation) =>
      // The security decision already creates a durable recipient-aware alert.
      // Do not produce a second, generic ineligible notice for the same block.
      invitation.sybil_status === 'BLOCKED' &&
      invitation.reward_status === 'FORFEITED'
        ? null
        : deriveUnreadInviteNotificationV2({
        invitation,
        paidReward: paidByInvite.get(invitation.invite_code) ?? null,
        rewardReady: queueByInvite.get(invitation.invite_code) ?? null,
        readState:
          stateByInvite.get(invitation.invite_code) ?? defaultReadState(),
      }),
    )
    .filter(
      (value): value is InviteNotificationPayloadV2 => value !== null,
    );

  return {
    notifications: sortUnreadInviteNotificationsV2(unread),
    inviteeWalletByCode,
    readStateByCode: stateByInvite,
  };
}

async function materializeNotificationHistory(
  wallet: string,
  loaded: LoadedNotificationSet,
): Promise<void> {
  if (loaded.notifications.length === 0) return;

  await Promise.all(
    loaded.notifications.map(async (notification) => {
      const { error } = await supabaseAdmin.rpc(
        'record_invite_notification_history',
        {
          p_inviter_wallet: wallet,
          p_invite_code: notification.inviteCode,
          p_kind: notification.kind,
          p_stage: notification.stage,
          p_event_at: notification.eventAt,
          p_reward_amount_wei: notification.rewardAmountWei,
          p_dapp_progress: notification.dappProgress,
          p_collapsed_progress: notification.collapsedProgress,
          p_friend_wallet:
            loaded.inviteeWalletByCode.get(notification.inviteCode) ?? null,
        },
      );

      if (error) {
        throw new Error(
          `Notification history could not be recorded: ${error.message}`,
        );
      }
    }),
  );
}

function parseAcknowledgement(value: unknown): NotificationAcknowledgement | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const raw = value as Record<string, unknown>;
  const inviteCode = String(raw.inviteCode ?? '')
    .trim()
    .toUpperCase();
  const stage = Number(raw.stage);
  const dappProgress =
    raw.dappProgress === null || raw.dappProgress === undefined
      ? null
      : Number(raw.dappProgress);
  const rewardReady = raw.rewardReady === true;

  if (
    !INVITE_CODE_PATTERN.test(inviteCode) ||
    !Number.isInteger(stage) ||
    stage < 1 ||
    stage > 6 ||
    (
      dappProgress !== null &&
      (!Number.isInteger(dappProgress) || dappProgress < 0 || dappProgress > 3)
    )
  ) {
    return null;
  }

  return {
    inviteCode,
    stage,
    dappProgress,
    rewardReady,
  };
}

function acknowledgementForNotification(
  notification: InviteNotificationPayloadV2,
): NotificationAcknowledgement {
  return {
    inviteCode: notification.inviteCode,
    stage: notification.stage,
    dappProgress: notification.dappProgress,
    rewardReady: notification.kind === 'REWARD_READY',
  };
}

function acknowledgementMatchesCurrent(
  requested: NotificationAcknowledgement,
  current: InviteNotificationPayloadV2,
): boolean {
  return (
    requested.inviteCode === current.inviteCode &&
    requested.stage === current.stage &&
    requested.dappProgress === current.dappProgress &&
    requested.rewardReady === (current.kind === 'REWARD_READY')
  );
}

function acknowledgementAlreadySatisfied(
  requested: NotificationAcknowledgement,
  state: InviteNotificationReadStateV2,
): boolean {
  const partialDappProgress =
    requested.dappProgress !== null &&
    requested.dappProgress < 3;
  const stageSatisfied =
    partialDappProgress ||
    state.highestStage >= requested.stage;
  const dappProgressSatisfied =
    requested.dappProgress === null ||
    state.dappProgressAcknowledged >= requested.dappProgress;
  const rewardReadySatisfied =
    !requested.rewardReady ||
    state.rewardReadyAcknowledgedAt !== null;

  return (
    stageSatisfied &&
    dappProgressSatisfied &&
    rewardReadySatisfied
  );
}

function rpcItemForAcknowledgement(
  acknowledgement: NotificationAcknowledgement,
): NotificationAcknowledgementRpcItem {
  const partialDappProgress =
    acknowledgement.dappProgress !== null &&
    acknowledgement.dappProgress < 3;

  return {
    inviteCode: acknowledgement.inviteCode,
    stage: partialDappProgress
      ? null
      : acknowledgement.stage,
    dappProgress: acknowledgement.dappProgress,
    rewardReady: acknowledgement.rewardReady,
  };
}

export async function GET(request: NextRequest) {
  let wallet: string;

  try {
    const session = await requireWalletSession({ request });
    wallet = session.walletAddress.toLowerCase();
  } catch (error) {
    const response = walletAuthResponse(error);
    if (response) return response;

    console.error(
      'Failed to validate notification wallet session:',
      error,
    );
    return noStoreJson(
      { error: 'Could not validate wallet verification.' },
      { status: 500 },
    );
  }

  try {
    const loaded = await loadUnreadNotifications(wallet);
    await materializeNotificationHistory(wallet, loaded);
    const notifications = loaded.notifications;

    return noStoreJson({
      notification: notifications[0] ?? null,
      notifications,
      unreadCount: notifications.length,
    });
  } catch (error) {
    console.error(
      'Failed to load VeInvite notifications:',
      error,
    );
    return noStoreJson(
      { error: 'Could not load notifications.' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) {
    return noStoreJson(
      { error: 'Invalid request origin.' },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return noStoreJson(
        { error: 'Invalid JSON body.' },
        { status: 400 },
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return noStoreJson(
      { error: 'Invalid JSON body.' },
      { status: 400 },
    );
  }

  const rawItems = Array.isArray(body.acknowledgements)
    ? body.acknowledgements
    : [body];

  if (
    rawItems.length < 1 ||
    rawItems.length > MAX_ACKNOWLEDGEMENTS
  ) {
    return noStoreJson(
      { error: 'Invalid notification acknowledgement count.' },
      { status: 400 },
    );
  }

  const acknowledgements = rawItems.map(parseAcknowledgement);
  if (acknowledgements.some((item) => item === null)) {
    return noStoreJson(
      { error: 'Invalid notification acknowledgement.' },
      { status: 400 },
    );
  }

  let wallet: string;
  try {
    const session = await requireWalletSession({ request });
    wallet = session.walletAddress.toLowerCase();
  } catch (error) {
    const response = walletAuthResponse(error);
    if (response) return response;

    console.error(
      'Failed to validate notification acknowledgement session:',
      error,
    );
    return noStoreJson(
      { error: 'Could not validate wallet verification.' },
      { status: 500 },
    );
  }

  try {
    const loaded = await loadUnreadNotifications(wallet);
    const currentNotifications = loaded.notifications;
    const currentByInvite = new Map(
      currentNotifications.map((notification) => [
        notification.inviteCode,
        notification,
      ]),
    );
    const items: NotificationAcknowledgementRpcItem[] = [];

    for (const requested of acknowledgements as NotificationAcknowledgement[]) {
      const current = currentByInvite.get(requested.inviteCode);

      if (current && acknowledgementMatchesCurrent(requested, current)) {
        items.push(
          rpcItemForAcknowledgement(
            acknowledgementForNotification(current),
          ),
        );
        continue;
      }

      const readState = loaded.readStateByCode.get(requested.inviteCode);
      if (
        readState &&
        acknowledgementAlreadySatisfied(requested, readState)
      ) {
        // A previous identical request may have committed successfully while
        // its HTTP response was lost. Replaying the monotonic DB acknowledgement
        // is safe: GREATEST()/COALESCE prevent older state from hiding a newer
        // notification, while the retry receives the same successful outcome.
        items.push(rpcItemForAcknowledgement(requested));
        continue;
      }

      return noStoreJson(
        { error: 'Notification state has changed.' },
        { status: 409 },
      );
    }

    const { data, error } = await supabaseAdmin.rpc(
      'acknowledge_invite_notifications_v2_batch',
      {
        p_inviter_wallet: wallet,
        p_items: items,
      },
    );

    if (error) {
      throw new Error(
        `Notification acknowledgement batch failed: ${error.message}`,
      );
    }

    const states = Array.isArray(data) ? data : [];
    if (states.length !== items.length) {
      throw new Error(
        'Notification acknowledgement batch returned an invalid result.',
      );
    }

    return noStoreJson({
      acknowledged: true,
      states,
    });
  } catch (error) {
    console.error(
      'Failed to acknowledge VeInvite notification:',
      error,
    );
    return noStoreJson(
      { error: 'Could not mark notification as read.' },
      { status: 500 },
    );
  }
}
