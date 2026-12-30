import type { Locale } from '@/lib/i18n/locales';
import { networkBeyondCopy } from '@/lib/i18n/networkBeyondCopy';
import { networkBeyond, NETWORK_BEYOND_CENTER } from '@/lib/networkBeyond';

import styles from './NetworkBeyond.module.css';

type Offset = { x: number; y: number };

/**
 * The places still to come behind a free seat or a friend who has not invited anybody yet: their friends,
 * and the friends of those. Stands inside the button, before the picture, so it moves with the person.
 */
export function NetworkBeyond({ out }: { /** From the centre of the network to this place. */ out: Offset }) {
  const { lines, seats } = networkBeyond(out);
  const c = NETWORK_BEYOND_CENTER;
  return (
    <svg className={styles.beyond} viewBox={`0 0 ${c * 2} ${c * 2}`} aria-hidden="true">
      {lines.map((line) => <path key={line.d} d={line.d} data-step={line.step} />)}
      {seats.map((seat) => <circle key={`${seat.x}:${seat.y}`} cx={seat.x} cy={seat.y} r={seat.r} data-step={seat.step} />)}
    </svg>
  );
}

/** Says in words what the dashed places show. Goes away once a friend of a friend is there to see. */
export function NetworkBeyondNote({ locale }: { locale: Locale }) {
  const [title, text] = networkBeyondCopy(locale);
  return <div className={styles.note}><strong>{title}</strong><p>{text}</p></div>;
}
