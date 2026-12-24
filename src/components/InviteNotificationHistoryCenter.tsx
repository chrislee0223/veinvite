'use client';

import { useContext, type ComponentProps } from 'react';

import {
  InviteNotificationHistoryCenter as UnifiedInviteNotificationHistoryCenter,
} from './UnifiedInviteNotificationHistoryCenter';
import { PreviewV2 } from './PreviewV2';
import { RoundRewardNotice } from './RoundRewardNotice';
import { useActiveWallet } from './WalletControl';
import { openRoundRewards, useRoundRewardNotice } from '@/hooks/useRoundRewardNotice';

type Props = ComponentProps<
  typeof UnifiedInviteNotificationHistoryCenter
>;

function WithRoundReward(props: Props) {
  const { notice, unread } = useRoundRewardNotice(useActiveWallet(), props.open);
  return (
    <UnifiedInviteNotificationHistoryCenter
      {...props}
      pinnedUnread={unread}
      pinned={notice ? (
        <RoundRewardNotice
          notice={notice}
          korean={props.locale === 'ko'}
          onGo={() => {
            props.onClose();
            openRoundRewards();
          }}
        />
      ) : null}
    />
  );
}

export function InviteNotificationHistoryCenter(props: Props) {
  // Outside the five-level preview nothing is requested, read or added.
  return useContext(PreviewV2)
    ? <WithRoundReward {...props} />
    : <UnifiedInviteNotificationHistoryCenter {...props} />;
}
