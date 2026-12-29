/**
 * Keeps downloaded files useful after a new deployment.
 *
 * Vercel's skew protection puts `?dpl=<deployment>` on every script address, so
 * each deployment made every phone download about 3 MB again, although most of
 * it (the wallet kit) had not changed. next.config.mjs therefore builds without
 * that id: the files named in the page itself have stable, content-hashed
 * addresses, and the page is never cached, so it always names current files.
 *
 * A screen opened later is different. Someone who still has yesterday's app open
 * needs yesterday's file, which only the id can find. This puts the id back on
 * exactly those later downloads, so nobody has to be reloaded.
 */
type WebpackRuntime = {
  p: string;
  l: (url: string, ...rest: unknown[]) => unknown;
  miniCssF?: (chunkId: string | number) => string;
};

declare const __webpack_require__: WebpackRuntime;

function withDeployment(url: string, deploymentId: string): string {
  return url.includes('?') ? url : `${url}?dpl=${deploymentId}`;
}

function isNamedInPage(selector: 'script' | 'link', url: string): boolean {
  const attribute = selector === 'script' ? 'src' : 'href';
  return Array.from(document.getElementsByTagName(selector)).some(
    (element) => element.getAttribute(attribute) === url,
  );
}

export function pinLaterDownloads(
  runtime: WebpackRuntime,
  deploymentId: string,
): void {
  // Read at call time by webpack, so this also covers React's own loading.
  const load = runtime.l;
  runtime.l = (url, ...rest) =>
    load(
      isNamedInPage('script', url) ? url : withDeployment(url, deploymentId),
      ...rest,
    );

  const cssName = runtime.miniCssF;
  if (cssName) {
    runtime.miniCssF = (chunkId) => {
      const name = cssName(chunkId);
      return isNamedInPage('link', runtime.p + name)
        ? name
        : withDeployment(name, deploymentId);
    };
  }
}

export function pinLaterDownloadsToThisDeployment(): void {
  const deploymentId = process.env.NEXT_PUBLIC_ASSET_DEPLOYMENT_ID;
  if (!deploymentId || typeof __webpack_require__ === 'undefined') return;
  pinLaterDownloads(__webpack_require__, deploymentId);
}

/**
 * The page and its files are two requests. If a deployment lands exactly between
 * them, a file named in the page can be gone. Opening the page again names the
 * right ones. This only listens until the first load ends, before anyone can
 * sign, claim or share, and does it at most once per opened app.
 */
export const FIRST_LOAD_RECOVERY_SCRIPT = `(function(){try{var k='veinvite_first_load_retry';
var f=function(e){var t=e.target,u=t&&(t.src||t.href);
if(!u||(t.tagName!=='SCRIPT'&&t.rel!=='stylesheet')||u.indexOf(location.origin+'/_next/static/')!==0)return;
try{if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,'1');if(sessionStorage.getItem(k)!=='1')return}catch(x){return}
removeEventListener('error',f,true);location.reload()};
addEventListener('error',f,true);
addEventListener('load',function(){removeEventListener('error',f,true)})}catch(e){}})()`;
