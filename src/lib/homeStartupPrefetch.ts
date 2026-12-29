import {
  DAPPKIT_ACCOUNT_STORAGE_KEY,
  DAPPKIT_SOURCE_STORAGE_KEY,
} from './walletConnectionResume.ts';

/**
 * A returning wallet's Home needs its invites and its permanent link. Both used
 * to be requested only after ~3 MB of wallet code had been downloaded, run and
 * reconnected. This starts the same two reads while that code is still arriving.
 *
 * It grants nothing: the server checks the session cookie against the wallet,
 * and both requests are plain GETs. Any missing, late, refused or foreign result
 * is dropped and Home performs its normal authoritative request instead.
 */
const PREFETCH_TIMEOUT_MS = 6_000;
export const PREFETCH_MAX_AGE_MS = 20_000;

type EarlyReads = {
  wallet: string;
  at: number;
  invites: Promise<Response | null>;
  link: Promise<Response | null>;
};

declare global {
  interface Window {
    __veinviteEarlyHome?: EarlyReads;
    __veinviteEarlyPool?: { at: number; answer: Promise<Response | null> };
  }
}

/** The reward pool is public and the same for everyone, so every visitor of Home reads it early. */
export const POOL_QUERY = 'panel=pool';

/** Runs in <head>, before any bundle. It must never throw. */
export const HOME_PREFETCH_SCRIPT = `(function(){try{if(location.pathname!=='/')return;
var c=new AbortController();setTimeout(function(){c.abort()},${PREFETCH_TIMEOUT_MS});
var g=function(u,h){return fetch(u,{cache:'no-store',credentials:'same-origin',headers:h||{},signal:c.signal}).then(function(r){return r.ok?r:null}).catch(function(){return null})};
window.__veinviteEarlyPool={at:Date.now(),answer:g('/api/rewards/multilevel/claims?${POOL_QUERY}')};
if((localStorage.getItem('${DAPPKIT_SOURCE_STORAGE_KEY}')||'').toLowerCase()!=='veworld')return;
var w=(localStorage.getItem('${DAPPKIT_ACCOUNT_STORAGE_KEY}')||'').toLowerCase();if(!/^0x[0-9a-f]{40}$/.test(w))return;
window.__veinviteEarlyHome={wallet:w,at:Date.now(),invites:g('/api/invites?inviter='+w),link:g('/api/referral-links?inviter='+w)};
window.__veinviteEarlyOwn={wallet:w,at:Date.now(),rounds:g('/api/rewards/multilevel/claims?wallet='+w),history:g('/api/rewards/multilevel/claims?wallet='+w+'&panel=history'),mission:g('/api/invites/mine?wallet='+w),
access:g('/api/auth/restriction',{'X-VeInvite-Expected-Wallet':w}),consent:g('/api/legal/consent')}}catch(e){}})()`;

/** One use only. A missing, refused or late answer is null and the panel asks again itself. */
export function takeEarlyPool(): Promise<Response | null> | null {
  if (typeof window === 'undefined') return null;
  const early = window.__veinviteEarlyPool;
  delete window.__veinviteEarlyPool;
  return early && Date.now() - early.at <= PREFETCH_MAX_AGE_MS
    ? early.answer
    : null;
}

/** One use only, and only for the wallet that Home is really showing. */
export function takeEarlyHomeReads(wallet: string): EarlyReads | null {
  const early = window.__veinviteEarlyHome;
  delete window.__veinviteEarlyHome;
  if (
    !early ||
    early.wallet !== wallet.toLowerCase() ||
    Date.now() - early.at > PREFETCH_MAX_AGE_MS
  ) {
    return null;
  }
  return {
    ...early,
    // A wallet without a link yet still needs the normal "ensure link" request.
    link: early.link.then(async (response) => {
      if (!response) return null;
      const body = (await response.clone().json()) as { referralLink?: unknown };
      return body.referralLink ? response : null;
    }).catch(() => null),
  };
}
