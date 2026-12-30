import { networkTeam, NETWORK_TEAM_CENTER, NETWORK_TEAM_DOT } from '@/lib/networkFriendActivity';

import styles from './NetworkTeam.module.css';

/** The people somebody invited, as dots on a ring round their picture. Stands before the picture and the name. */
export function NetworkTeam({ direct, live, out }: {
  direct: number;
  /** How many of them take part in the running round. Unknown shows them as resting without a claim in words. */
  live?: number;
  /** From the centre of the network to this person; the ring starts on the far side. */
  out: { x: number; y: number };
}) {
  if (direct < 1) return null;
  const { rings, dots } = networkTeam(direct, live ?? 0, Math.atan2(out.y, out.x));
  const outer = rings[rings.length - 1];
  const c = NETWORK_TEAM_CENTER;
  return (
    <svg className={styles.team} viewBox={`0 0 ${c * 2} ${c * 2}`} aria-hidden="true" data-team={rings.length}>
      <circle className={styles.ground} cx={c} cy={c} r={outer + NETWORK_TEAM_DOT + 2} />
      {rings.map((radius) => <circle key={radius} className={styles.ring} cx={c} cy={c} r={radius} />)}
      {dots.map((dot) => (
        <circle key={dot.key} className={dot.live ? styles.live : styles.dot} cx={dot.x} cy={dot.y} r={NETWORK_TEAM_DOT} />
      ))}
    </svg>
  );
}
