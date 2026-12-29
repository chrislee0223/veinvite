import { isLocale, type SupportedLocale } from './i18n/locales';
import { WALLET_CONNECT_INTENT_EVENT } from './walletConnectionResume';

// While a wallet connects or leaves, Home is unmounted and only a waiting surface
// is left. A picture of the last screen stands there instead of an empty page, so
// the app does not go dark and come back. It is a dead copy: no handlers, no data
// access, never focusable, and it does not decide anything about the session.
const STILL_TTL_MS = 2 * 60_000;
export type ScreenStill = { node: HTMLElement; css: string };
let still: (ScreenStill & { at: number }) | null = null;

// styled-jsx takes a component's rules away with the component, so the copy brings them along.
const JSX_SHEETS = 'style[data-styled-jsx]';

function readComponentCss(): string {
  return [...document.querySelectorAll<HTMLStyleElement>(JSX_SHEETS)]
    .flatMap(({ sheet }) => [...(sheet?.cssRules ?? [])].map((rule) => rule.cssText))
    .join('\n');
}

/** Shows the copy in the host; the returned function takes it away with its rules. */
export function showScreenStill({ node, css }: ScreenStill, host: HTMLElement): () => void {
  const style = document.createElement('style');
  style.textContent = css;
  const sheets = document.querySelectorAll(JSX_SHEETS);
  const last = sheets[sheets.length - 1];
  if (last) last.after(style);
  else document.head.append(style);
  host.replaceChildren(node.cloneNode(true));
  return () => style.remove();
}

export function captureScreenStill(): void {
  still = null;
  const screen = document.querySelector<HTMLElement>('main.screen');
  if (!screen) return;
  const node = screen.cloneNode(true) as HTMLElement;
  // Nothing may find the copy by the hooks that belong to the live screen.
  for (const element of [node, ...node.querySelectorAll<HTMLElement>('*')]) {
    element.removeAttribute('id');
  }
  node.querySelectorAll('script, iframe, audio, video').forEach((element) => element.remove());
  still = { node, css: readComponentCss(), at: Date.now() };
}

export function readScreenStill(): ScreenStill | null {
  if (!still) return null;
  if (Date.now() - still.at > STILL_TTL_MS) still = null;
  return still;
}

export function clearScreenStill(): void {
  still = null;
}

/** The connect button announces itself before the wallet opens; a failed switch drops the copy. */
export function watchScreenStill(): () => void {
  window.addEventListener(WALLET_CONNECT_INTENT_EVENT, captureScreenStill);
  window.addEventListener('veinvite-wallet-session-invalid', clearScreenStill);
  return () => {
    window.removeEventListener(WALLET_CONNECT_INTENT_EVENT, captureScreenStill);
    window.removeEventListener('veinvite-wallet-session-invalid', clearScreenStill);
  };
}

/** Home that opens again after a login starts in the language already on screen. */
export function localeAfterStartup(): SupportedLocale {
  if (typeof document === 'undefined') return 'en';
  const { lang, dataset } = document.documentElement;
  return dataset.veinviteAppReady === 'true' && isLocale(lang) ? lang : 'en';
}
