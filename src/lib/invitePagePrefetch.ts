/**
 * An invite page shows nothing until its link has been checked, and that check used to start only after all wallet
 * code had been downloaded and run. This asks the same question while the code is still arriving.
 *
 * It is the plain, read-only GET that the page sends itself. A missing, refused or late answer is dropped, and the
 * page asks again as before.
 */
const TIMEOUT_MS = 6_000;
const MAX_AGE_MS = 30_000;

type EarlyInvite = { url: string; at: number; answer: Promise<Response | null> };

declare global {
  interface Window {
    __veinviteEarlyInvite?: EarlyInvite;
  }
}

/** Runs in <head>, before any bundle. It must never throw. */
export const INVITE_PREFETCH_SCRIPT = `(function(){try{var p=location.pathname,r=/^\\/r\\/([A-Za-z0-9_-]{16,64})\\/?$/.exec(p),i=/^\\/i\\/([A-HJ-NP-Z2-9]{7})\\/?$/i.exec(p);if(!r&&!i)return;
var u=r?'/api/referral-links/'+r[1]:'/api/invites/'+i[1].toUpperCase();
var c=new AbortController();setTimeout(function(){c.abort()},${TIMEOUT_MS});
window.__veinviteEarlyInvite={url:u,at:Date.now(),answer:fetch(u,{cache:'no-store',credentials:'same-origin',signal:c.signal}).then(function(r){return r.ok?r:null}).catch(function(){return null})}}catch(e){}})()`;

/** One use only, and only for the link that the page is really showing. */
export function takeEarlyInvite(url: string): Promise<Response | null> | null {
  if (typeof window === 'undefined') return null;
  const early = window.__veinviteEarlyInvite;
  delete window.__veinviteEarlyInvite;
  return early && early.url === url && Date.now() - early.at <= MAX_AGE_MS ? early.answer : null;
}
