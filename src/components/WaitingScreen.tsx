'use client';

import type { ReactNode } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';

import { readScreenStill, showScreenStill } from '@/lib/screenStill';
import styles from './WaitingScreen.module.css';

/** Keeps the last screen in place while the session is checked; the brand when there is none. */
export function WaitingScreen({ children }: { children: ReactNode }) {
  const [still] = useState(readScreenStill);
  const host = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!still || !host.current) return;
    host.current.inert = true;
    return showScreenStill(still, host.current);
  }, [still]);

  return still
    ? <div ref={host} className={styles.still} aria-hidden="true" data-veinvite-screen-still="true" />
    : <div className={styles.brand} aria-hidden="true">{children}</div>;
}
