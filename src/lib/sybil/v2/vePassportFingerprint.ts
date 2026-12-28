import type { VePassportReferralSnapshot } from '@/lib/sybil/vePassportSignals';

export function vePassportSnapshotFingerprint(
  snapshot: VePassportReferralSnapshot,
  entryClass: string | null,
): string {
  return [
    snapshot.passportVersion,
    snapshot.activationRoundId ?? 'none',
    entryClass ?? 'none',
    snapshot.inviter.resolvedPassport,
    snapshot.invitee.resolvedPassport,
    snapshot.inviter.signalCount,
    snapshot.invitee.signalCount,
    snapshot.inviter.blacklisted ? 1 : 0,
    snapshot.invitee.blacklisted ? 1 : 0,
    snapshot.invitee.passportBlacklisted ? 1 : 0,
    snapshot.invitee.preActivationCumulativeScore,
    snapshot.invitee.delegatee ?? 'none',
    snapshot.invitee.delegator ?? 'none',
  ].join(':');
}
