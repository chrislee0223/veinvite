'use client';

import { useLayoutEffect, useRef } from 'react';

import { getVeChainExplorerAddressUrl } from '@/lib/vechainExplorer';

import styles from './NetworkFriendCard.module.css';
import { NetworkWalletIdentity, NetworkWalletLabel } from './NetworkWalletIdentity';

const ROOM_FOR_NAME = 28;

/** What opens when somebody in a network is tapped. The same card in one's own and in other people's networks. */
export function NetworkFriendCard({ address, live, raised, dir, closeLabel, stats, action, onClose, onCovered }: {
  address: string;
  /** Gold ring as in the network itself. */
  live: boolean;
  /** Leaves room for the button back to the inviter. */
  raised: boolean;
  dir: 'ltr' | 'rtl';
  closeLabel: string;
  stats: { label: string; value: number }[];
  action?: { label: string; disabled: boolean; onClick: () => void };
  onClose: () => void;
  /** The card covers the person it is about by this many pixels: the network should move up. */
  onCovered: (pixels: number) => void;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    const stage = card?.parentElement;
    const wallet = address.toLowerCase();
    const person = stage?.querySelector(`[data-elastic$=">${wallet}"], [data-elastic="${wallet}>"]`);
    if (!card || !stage || !person) return;
    const covered = person.getBoundingClientRect().bottom + ROOM_FOR_NAME - stage.getBoundingClientRect().top - card.offsetTop;
    if (covered > 0) onCovered(covered);
    // Only when somebody else is chosen, never while the network is being moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);
  const linked = /^0x[0-9a-fA-F]{40}$/.test(address);
  const shortAddress = linked ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;
  return (
    <aside
      ref={cardRef}
      className={`${styles.card}${raised ? ` ${styles.raised}` : ''} networkFriendCard`}
      data-no-pan="true"
      data-network-interactive="true"
      dir={dir}
    >
      <div className={styles.head}>
        <span className={`${styles.picture}${live ? ` ${styles.live}` : ''}`}>
          <NetworkWalletIdentity key={address} address={address} root showLabel={false} size={44} />
        </span>
        <div className={styles.who}>
          <strong><NetworkWalletLabel address={address} /></strong>
          {linked ? (
            <a
              href={getVeChainExplorerAddressUrl(address)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="VeChain Explorer"
              title={address}
              dir="ltr"
            >
              {shortAddress} ↗
            </a>
          ) : <span dir="ltr">{shortAddress}</span>}
        </div>
        <button type="button" className={styles.close} onClick={onClose} aria-label={closeLabel}>×</button>
      </div>
      <dl className={styles.stats}>
        {stats.map(({ label, value }) => (
          <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>
        ))}
      </dl>
      {action ? (
        <button type="button" className={styles.action} onClick={action.onClick} disabled={action.disabled}>
          {action.label}
        </button>
      ) : null}
    </aside>
  );
}
