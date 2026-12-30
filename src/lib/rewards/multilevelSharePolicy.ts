import type {MultilevelCategory} from './multilevelRewardPolicy.ts';

export const categories = ['onboarding','active','leader'] as const;
/** Wording used and verified in X posts. The app shows its own names from the `roundReward` copy. */
export const labels = {
  onboarding:['New invite','신규 초대'],
  active:['Friend activity','친구 활동'],
  leader:['Leader','리더'],
} as const;

export function displayB3tr(raw:string) {
  if (!/^(0|[1-9][0-9]{0,77})$/.test(raw)) throw new Error('INVALID_AMOUNT');
  const value=BigInt(raw);
  if (value>0n && value<10n**16n) return '0.'+raw.padStart(18,'0').replace(/0+$/,'');
  const cents=(value+5n*10n**15n)/10n**16n;
  return (cents/100n).toString()+'.'+(cents%100n).toString().padStart(2,'0');
}

/** Estimates show the base reward only: the rest is the extra for sharing on X. */
export const basePart=(total:string|bigint) => String(BigInt(total)-BigInt(total)/10n);

/** The `card` part only selects the preview image on X. The token alone identifies the reward. */
export function shareLink(key:string,token:string,category?:MultilevelCategory) {
  return 'https://veinvite.vercel.app/s/'+encodeURIComponent(key)+'?xp='+token+(category?'&card='+category:'');
}

/** X may return the same address in a slightly different form. Site, page and token must match. `card` is decoration. */
export function isShareLink(candidate:string|undefined,link:string) {
  try {
    const [found,expected]=[candidate??'',link].map(raw=>new URL(raw.trim().replace(/&amp;/gi,'&')));
    const page=(url:URL)=>url.origin+url.pathname.replace(/\/$/,'');
    const tokens=found.searchParams.getAll('xp');
    return page(found)===page(expected) && !found.username && !found.password && tokens.length===1 &&
      tokens[0].toLowerCase()===expected.searchParams.get('xp')?.toLowerCase();
  } catch {return false}
}

export type ShareFacts = {category:MultilevelCategory;round:number;base:string;link:string};
const messages = {
  onboarding:'I invited a friend to VeBetterDAO through @Veinvite!',
  active:'My friends kept using VeBetterDAO after joining through @Veinvite!',
  leader:'I invited the most friends to VeBetterDAO through @Veinvite this round!',
};
/** The mention and the last line match the live app's posts. Only #B3TR and #VeBetterDAO are checked. */
export function shareCopy(f:ShareFacts) {
  const reward=labels[f.category][0]+' reward';
  return [messages[f.category],reward+' · '+displayB3tr(f.base)+' #B3TR',
    'VeBetter Round '+f.round+' #VeBetterDAO',f.link,'','#VeChain #Web3 #Crypto'].join('\n');
}

// Verify only positive evidence. Unreadable or incomplete observations remain pending.
export function verifyShareContent(f:ShareFacts,text:string|undefined,links:readonly string[]) {
  if (!text || !links.length) return 'RETRY';
  const visible=text.replace(/https?:\/\/\S+/gi,' ').replace(/\s+/g,' ').toLowerCase();
  const amount=displayB3tr(f.base).replace('.', '\\.');
  const rounds=[...visible.matchAll(/\bround\s+([0-9]\S*)/g)];
  const ok = Number.isSafeInteger(f.round) && f.round>0 &&
    rounds.length===1 && rounds[0][1]===String(f.round) &&
    links.some(url=>isShareLink(url,f.link)) && /\bveinvite\b/.test(visible) &&
    /(?:^|\s)#vebetterdao\b/.test(visible) &&
    new RegExp('\\b'+labels[f.category][0].toLowerCase()+' reward\\b').test(visible) &&
    new RegExp('(?:^|\\s)'+amount+' #b3tr\\b').test(visible);
  return ok?'VALID':'MISMATCH';
}

/** Sharing opens when the coins are in the wallet. The extra reward itself still waits for finality. */
export const shareOpen=(row:Pick<WalletRound,'state'|'arrived'>)=>row.state==='CONFIRMED'||row.state==='RESERVED'&&!!row.arrived;

export type WalletRound = {
  round:number; closes?:string; closing?:boolean; base:string; connectUrl?:string; state:'OPEN'|'RESERVED'|'CONFIRMED';
  /** The transfer is on the chain but not final yet. */
  arrived?:boolean;
  breakdown:{category:MultilevelCategory;baseClaimWei:string;xShareHeldWei?:string;offsetWei?:string}[];
  shareResults?:{category:MultilevelCategory;amount:string;reason?:'UNSHARED'|'PRIVATE'|'DELETED'|'EDITED'|null;state:'QUEUED'|'PAID'|'RETURNED'|'REVIEW'}[];
  offers:{category:MultilevelCategory;token:string;amount:string;deadline:string;
    review?:boolean;state:'OFFERED'|'HOLDING';checkAt:string|null;link?:string}[];
};
