import { friendDots } from '@/lib/networkFriendActivity';

import styles from './NetworkFriendDots.module.css';

type Friend = { wallet: string; direct: number; friendsLive?: number; x: number; y: number };
type Props = { friends: Friend[]; center: { x: number; y: number }; scope: string; keep?: string };

/** Beyond this many people the small dots would only be noise. */
const DOTS_UP_TO = 24;

export function NetworkFriendDotLines({ friends, center, scope }: Props) {
  if (friends.length > DOTS_UP_TO) return null;
  return friends.flatMap((friend) => friendDots(friend, center).map((dot) => (
    <path
      key={dot.key}
      d={`M ${friend.x} ${friend.y} L ${dot.x} ${dot.y}`}
      className={`${styles.line}${dot.live ? ` ${styles.live}` : ''}`}
      data-elastic-line={`${scope}${dot.key}`}
    />
  )));
}

export function NetworkFriendDots({ friends, center, scope, keep }: Props) {
  if (friends.length > DOTS_UP_TO) return null;
  return friends.flatMap((friend) => friendDots(friend, center).map((dot) => (
    <i
      key={dot.key}
      className={`${styles.dot}${dot.live ? ` ${styles.live}` : ''}`}
      style={{ left: dot.x, top: dot.y }}
      aria-hidden="true"
      data-dive-keep={keep === friend.wallet.toLowerCase() ? '' : undefined}
      data-elastic={`${scope}${dot.key}`}
      data-elastic-parent={`${scope}${friend.wallet.toLowerCase()}`}
    />
  )));
}
