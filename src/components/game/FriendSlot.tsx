'use client';

import { GameIcon, missionStates } from './GameUi';
import { gameCopy } from '@/lib/i18n/game/gameCopy';
import type { SupportedLocale } from '@/lib/i18n/locales';
import type { PROGRESS_CLAIM_COPY } from '@/lib/i18n/progressClaimCopy';
import type { REFERRAL_LINK_COPY } from '@/lib/i18n/referralLinkCopy';
import {
  canEndIncompleteReferral,
  missionFlags,
  nextMissionLabel,
} from '@/lib/homeClientHelpers';
import { nodeWallet } from '@/lib/networkAppViewHelpers';
import type { InviteRecord } from '@/lib/types';

/** The friend's place on the same four-step map, in small. */
function MissionDots({ invite }: { invite: InviteRecord }) {
  const flags = missionFlags(invite);
  const [firstApp, , appsDone, conversionDone, voteDone] = flags;
  const states = missionStates({
    appsDone,
    conversionDone,
    voteDone,
    conversionOpen: firstApp,
    voteOpen: conversionDone,
  });

  return (
    <div className="missionDots" role="img" aria-label={`${flags.filter(Boolean).length}/5`}>
      {(['wallet', 'apps', 'swap', 'vote'] as const).map((icon, index) => (
        <span key={icon} className={`missionDot ${states[index]}`}>
          <GameIcon name={icon} size={18} />
        </span>
      ))}
    </div>
  );
}

export function FriendSlot({
  number,
  invite,
  copy,
  progressCopy,
  onShare,
  shareDisabled,
  onCopyLegacy,
  onCancelLegacy,
  onReleaseInvite,
  copyLabel,
  cancelLabel,
  releaseLabel,
  canaryReleaseEnabled = false,
  locale,
}: {
  number: 1 | 2;
  invite?: InviteRecord;
  copy: (typeof REFERRAL_LINK_COPY)[SupportedLocale];
  progressCopy: (typeof PROGRESS_CLAIM_COPY)[SupportedLocale];
  onShare: () => void;
  shareDisabled: boolean;
  onCopyLegacy: (invite: InviteRecord) => void;
  onCancelLegacy: (
    invite: InviteRecord,
    trigger: HTMLButtonElement,
  ) => void;
  onReleaseInvite: (
    invite: InviteRecord,
    trigger: HTMLButtonElement,
  ) => void;
  copyLabel: string;
  cancelLabel: string;
  releaseLabel: string;
  canaryReleaseEnabled?: boolean;
  locale: SupportedLocale;
}) {
  const game = gameCopy(locale);
  const legacyWaiting =
    Boolean(invite) &&
    invite?.status === 'PENDING_ACCEPTANCE' &&
    !invite.inviteeAddress;

  if (!invite) {
    return (
      <button
        type="button"
        className="friendSlot available"
        disabled={shareDisabled}
        onClick={onShare}
      >
        <span className="slotNumber"><GameIcon name="plus" size={20} /></span>
        <strong>{progressCopy.inviteFriend}</strong>
      </button>
    );
  }

  if (legacyWaiting) {
    return (
      <div className="friendSlot legacy">
        <span className="slotNumber">{number}</span>
        <div className="slotCopy">
          <strong>{copy.slotLegacyWaiting}</strong>
        </div>
        <div className="legacyActions">
          <button type="button" onClick={() => onCopyLegacy(invite)}>
            {copyLabel}
          </button>
          <button
            type="button"
            className="danger"
            onClick={(event) =>
              onCancelLegacy(invite, event.currentTarget)}
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    );
  }

  const allMissions = missionFlags(invite).every(Boolean);
  const showRelease = canEndIncompleteReferral(invite) ||
    (canaryReleaseEnabled && invite.code === 'CANARY_VISUAL_ONLY_1' && !allMissions);
  const finalChecking = allMissions && !invite.slotReleasedAt;
  const shortInvitee = invite.inviteeAddress
    ? nodeWallet(invite.inviteeAddress)
    : '';
  const statusText = finalChecking
    ? progressCopy.finalCheck
    : invite.status === 'UNDER_REVIEW'
      ? copy.slotReview
      : null;
  const flags = missionFlags(invite);
  const step = !flags[2] ? nextMissionLabel(invite) : !flags[3] ? game.swap : game.vote;

  return (
    <div className={`friendSlot detailed ${finalChecking ? 'review' : 'progress'} ${showRelease ? 'releasable' : ''}`}>
      <div className="slotCopy">
        <div className="slotTop">
          <strong>{statusText ?? step}</strong>
          {shortInvitee ? (
            <small className="inviteeWalletLabel" dir="ltr" title={invite.inviteeAddress}>
              {shortInvitee}
            </small>
          ) : null}
        </div>
        <MissionDots invite={invite} />
      </div>
      {showRelease ? (
        <button
          type="button"
          className="slotReleaseButton"
          aria-label={`${releaseLabel}: ${shortInvitee}`}
          title={releaseLabel}
          onClick={(event) => onReleaseInvite(invite, event.currentTarget)}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}
