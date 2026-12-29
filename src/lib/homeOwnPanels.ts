import { PREFETCH_MAX_AGE_MS } from './homeStartupPrefetch.ts';

const PANELS = ['rounds', 'history', 'mission', 'access', 'consent'] as const;

/**
 * What only the signed-in wallet sees on Home: its claim cards, its payments and its own open mission. Each used to
 * be asked for once Home was on screen, and then pushed everything below it down. The head script asks for them
 * together with the invites (see homeStartupPrefetch), and Home draws them with its first paint.
 *
 * "access" and "consent" are the two checks that Home waits for after the wallet session has been confirmed. The
 * session is still confirmed first, and only a clear yes for the same wallet is used; anything else is asked again.
 *
 * Each answer counts once, as the first read of its panel. Without one the panel asks by itself, as it always did.
 */
export type OwnPanel = (typeof PANELS)[number];

type Early = { wallet: string; at: number } & Record<OwnPanel, Promise<Response | null>>;

declare global {
  interface Window {
    __veinviteEarlyOwn?: Early;
  }
}

const early = typeof window === 'undefined' ? undefined : window.__veinviteEarlyOwn;
const bodies = new Map<OwnPanel, Promise<unknown>>();
const arrived = new Map<OwnPanel, unknown>();

if (early) {
  delete window.__veinviteEarlyOwn;
  for (const panel of PANELS) {
    bodies.set(panel, early[panel]
      .then((response) => response?.json())
      .then((body: unknown) => {
        if (body && bodies.has(panel)) arrived.set(panel, body);
        return body ?? null;
      })
      .catch(() => null));
  }
}

const usable = (wallet: string) =>
  early?.wallet === wallet.toLowerCase() && Date.now() - early.at <= PREFETCH_MAX_AGE_MS;

/** The answer, when it has already arrived. For the first paint; it does not use the answer up. */
export function peekOwnPanel<T>(panel: OwnPanel, wallet: string): T | null {
  return usable(wallet) ? (arrived.get(panel) as T | undefined) ?? null : null;
}

/** The answer as the panel's first read, once. It may still be on its way. Null: ask yourself. */
export function takeOwnPanel<T>(panel: OwnPanel, wallet: string): Promise<T | null> | null {
  const body = bodies.get(panel);
  bodies.delete(panel);
  arrived.delete(panel);
  return body && usable(wallet) ? body as Promise<T | null> : null;
}

/** The server found no restriction for this wallet while the app was starting. */
export async function earlyAccessIsClear(wallet: string): Promise<boolean> {
  const answer = await takeOwnPanel<{
    authenticated?: boolean; restricted?: boolean; restrictionKind?: string | null;
  }>('access', wallet);
  return answer?.authenticated === true && answer.restricted === false && answer.restrictionKind === null;
}

/** The server found this wallet's consent to the current terms while the app was starting. */
export async function earlyConsentIsGiven(wallet: string): Promise<boolean> {
  const answer = await takeOwnPanel<{ accepted?: boolean; walletAddress?: string }>('consent', wallet);
  return answer?.accepted === true && answer.walletAddress?.toLowerCase() === wallet.toLowerCase();
}
