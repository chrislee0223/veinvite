import type {MultilevelCategory} from './multilevelRewardPolicy.ts';

export const categories = ['onboarding','active','leader'] as const;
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
export function shareLink(key:string,token:string,card?:MultilevelCategory|null) {
  return 'https://veinvite.vercel.app/s/'+encodeURIComponent(key)+'?xp='+token+(card?'&card='+card:'');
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

export type ShareFacts = {round:number;base:string;link:string};
/** Settled numbers of the round. `direct` are the new friends invited by this person, not by a friend. */
export type RoundFriends = {onboarding:number;direct:number;active:number};
type SharedRound = Pick<WalletRound,'round'|'base'|'breakdown'|'friends'>;

/** Only what really arrived is mentioned. */
export const receivedTypes=(row:Pick<WalletRound,'breakdown'>)=>
  categories.filter(type=>row.breakdown.some(part=>part.category===type&&BigInt(part.baseClaimWei)>0n));

/** The preview image: the leader's, the one of the only reward, or the general one. */
export function shareCard(row:Pick<WalletRound,'breakdown'>):MultilevelCategory|null {
  const types=receivedTypes(row);
  return types.includes('leader')?'leader':types.length===1?types[0]:null;
}

const people=(count:number,kind:string)=>count+' '+kind+(count===1?' friend':' friends');
const known=(count:number|undefined)=>Number.isSafeInteger(count)&&count!>0?count!:0;

/** One post for the round, always in English. It names the rewards this person received, with their numbers. */
export function shareCopy(row:SharedRound,link:string) {
  const types=receivedTypes(row);
  const amount=displayB3tr(row.base)+' #B3TR 🎉';
  const fresh=known(row.friends?.onboarding), active=known(row.friends?.active);
  const only=types.length===1?types[0]:null;
  const lines=only==='onboarding'&&fresh?
      // A friend of a friend was brought by someone else.
      [(row.friends!.direct===fresh?'I brought '+people(fresh,'new')+' to VeBetterDAO with @Veinvite':
        people(fresh,'new')+' joined VeBetterDAO through my @Veinvite network')+' and I earned '+amount]:
    only==='active'&&active?
      [people(active,'active')+' in my @Veinvite network this round and I earned '+amount]:
      [types.includes('leader')?'Round leader on @Veinvite 🏆':'This round with @Veinvite:',
        ...(types.includes('onboarding')?['🤝 '+(fresh?people(fresh,'new'):'New friends')]:[]),
        ...(types.includes('active')?['🔥 '+(active?people(active,'active'):'Active friends')]:[]),
        'I earned '+amount];
  return [...lines,'','VeBetter Round '+row.round+' #VeBetterDAO',link,'','#VeChain #Web3 #Crypto'].join('\n');
}

// Verify only positive evidence. Unreadable or incomplete observations remain pending.
// The words and numbers around the amount are the author's: a later correction must not cost the reward.
export function verifyShareContent(f:ShareFacts,text:string|undefined,links:readonly string[]) {
  if (!text || !links.length) return 'RETRY';
  const visible=text.replace(/https?:\/\/\S+/gi,' ').replace(/\s+/g,' ').toLowerCase();
  const amount=displayB3tr(f.base).replace('.', '\\.');
  const rounds=[...visible.matchAll(/\bround\s+([0-9]\S*)/g)];
  const ok = Number.isSafeInteger(f.round) && f.round>0 &&
    rounds.length===1 && rounds[0][1]===String(f.round) &&
    links.some(url=>isShareLink(url,f.link)) && /\bveinvite\b/.test(visible) &&
    /(?:^|\s)#vebetterdao\b/.test(visible) &&
    new RegExp('(?:^|\\s)'+amount+' #b3tr\\b').test(visible);
  return ok?'VALID':'MISMATCH';
}

/** Sharing opens when the coins are in the wallet. The extra reward itself still waits for finality. */
export const shareOpen=(row:Pick<WalletRound,'state'|'arrived'>)=>row.state==='CONFIRMED'||row.state==='RESERVED'&&!!row.arrived;

export type WalletRound = {
  round:number; closes?:string; closing?:boolean; awaitingBoundary?:boolean; lateWindow?:boolean; base:string; connectUrl?:string; state:'OPEN'|'RESERVED'|'CONFIRMED';
  /** The transfer is on the chain but not final yet. */
  arrived?:boolean;
  breakdown:{category:MultilevelCategory;baseClaimWei:string;xShareHeldWei?:string;offsetWei?:string}[];
  friends?:RoundFriends;
  /** One for the round: `category` is always 'round'. */
  shareResults?:{category:'round';amount:string;reason?:'UNSHARED'|'PRIVATE'|'DELETED'|'EDITED'|null;state:'QUEUED'|'PAID'|'RETURNED'|'REVIEW'}[];
  offers:{category:'round';token:string;amount:string;deadline:string;
    review?:boolean;state:'OFFERED'|'HOLDING';checkAt:string|null;link?:string;
    connectionless?:{mode:'paste'|'search';checked:boolean;submitted:boolean;rejected?:boolean}}[];
};
