'use client';

import { useEffect, useState } from 'react';

const SEEN_KEY = 'veinvite_network_hold_hint_v1';
const HINT_MS = 3_400;

/**
 * Shown once: a finger holds the first friend and moves them a little, so that
 * the gesture is learned without a sentence. Any touch ends it.
 */
export function NetworkHoldHint({ x, y, scale }: { x: number; y: number; scale: number }) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(SEEN_KEY)) return;
    } catch {
      return;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    let end = 0;
    const stop = () => {
      window.clearTimeout(start);
      window.clearTimeout(end);
      window.removeEventListener('pointerdown', stop, true);
      setShown(false);
    };
    const start = window.setTimeout(() => {
      try { window.localStorage.setItem(SEEN_KEY, '1'); } catch { /* it may show again */ }
      setShown(true);
      end = window.setTimeout(stop, HINT_MS);
    }, 900);
    window.addEventListener('pointerdown', stop, true);
    return stop;
  }, []);

  if (!shown) return null;
  return (
    <span className="holdHint" aria-hidden="true" style={{ left: x, top: y, transform: `scale(${1 / scale})` }}>
      <i />
      <svg width="34" height="34" viewBox="0 0 24 24" fill="var(--gx-bg)" stroke="var(--gx-ink)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 11.5V4.8a1.8 1.8 0 0 1 3.6 0v5.4l4.9 1a2.6 2.6 0 0 1 2 3l-.8 4.1a3.6 3.6 0 0 1-3.5 2.9h-2.8a4 4 0 0 1-3.1-1.5l-4-5a1.7 1.7 0 0 1 2.5-2.3L9 13.4z" />
      </svg>
      <style jsx>{`
        .holdHint { position: absolute; z-index: 60; width: 0; height: 0; pointer-events: none; }
        .holdHint > * { position: absolute; }
        i { left: -30px; top: -30px; width: 60px; height: 60px; box-sizing: border-box; border: 2px solid var(--gx-gold-edge); border-radius: 50%; opacity: 0; animation: holdRing ${HINT_MS}ms ease-in-out both; }
        svg { left: -13px; top: -5px; opacity: 0; animation: holdFinger ${HINT_MS}ms ease-in-out both; }
        @keyframes holdFinger { 0% { opacity: 0; transform: translate(10px,14px); } 14% { opacity: 1; transform: translate(0,0); } 20%,40% { opacity: 1; transform: scale(.88); } 62%,74% { opacity: 1; transform: translate(34px,-18px) scale(.88); } 88%,100% { opacity: 0; transform: translate(34px,-10px); } }
        @keyframes holdRing { 0%,18% { opacity: 0; transform: scale(.7); } 32%,40% { opacity: 1; transform: scale(1); } 62%,74% { opacity: 1; transform: translate(34px,-18px); } 88%,100% { opacity: 0; transform: translate(34px,-18px); } }
      `}</style>
    </span>
  );
}
