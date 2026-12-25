import type {MultilevelCategory} from './multilevelRewardPolicy.ts';

export const categories = ['onboarding','active','leader'] as const;
export const labels = {
  onboarding:['New invite','신규 초대'],
  active:['Friend activity','친구 활동'],
  leader:['Leader','리더'],
} as const;

/** Names shown in the app (decision 26). `labels` stays the wording used and verified in X posts. */
export const rewardNames = {
  onboarding:['New Invite Rewards','신규 초대 보상'],
  active:['Friend Activity Rewards','친구 활동 보상'],
  leader:['Leader Rewards','리더 보상'],
} as const;

export function displayB3tr(raw:string) {
  if (!/^(0|[1-9][0-9]{0,77})$/.test(raw)) throw new Error('INVALID_AMOUNT');
  const value=BigInt(raw);
  if (value>0n && value<10n**16n) return '0.'+raw.padStart(18,'0').replace(/0+$/,'');
  const cents=(value+5n*10n**15n)/10n**16n;
  return (cents/100n).toString()+'.'+(cents%100n).toString().padStart(2,'0');
}

/** The `card` part only selects the preview image on X. The token alone identifies the reward. */
export function shareLink(key:string,token:string,category?:MultilevelCategory) {
  return 'https://veinvite.vercel.app/s/'+encodeURIComponent(key)+'?xp='+token+(category?'&card='+category:'');
}

export type ShareFacts = {category:MultilevelCategory;round:number;base:string;link:string};
const messages = {
  onboarding:'I invited a friend to VeBetterDAO through VeInvite!',
  active:'My friends kept using VeBetterDAO after joining through VeInvite!',
  leader:'I invited the most friends to VeBetterDAO through VeInvite this round!',
};
export function shareCopy(f:ShareFacts) {
  const reward=labels[f.category][0]+' reward';
  return [messages[f.category],reward+' · '+displayB3tr(f.base)+' #B3TR',
    'VeBetter Round '+f.round+' #VeBetterDAO',f.link].join('\n');
}

// Verify only positive evidence. Unreadable or incomplete observations remain pending.
export function verifyShareContent(f:ShareFacts,text:string|undefined,links:readonly string[]) {
  if (!text || !links.length) return 'RETRY';
  const visible=text.replace(/https?:\/\/\S+/gi,' ').replace(/\s+/g,' ').toLowerCase();
  const amount=displayB3tr(f.base).replace('.', '\\.');
  const rounds=[...visible.matchAll(/\bround\s+([0-9]\S*)/g)];
  const ok = Number.isSafeInteger(f.round) && f.round>0 &&
    rounds.length===1 && rounds[0][1]===String(f.round) &&
    links.includes(f.link) && /\bveinvite\b/.test(visible) &&
    /(?:^|\s)#vebetterdao\b/.test(visible) &&
    new RegExp('\\b'+labels[f.category][0].toLowerCase()+' reward\\b').test(visible) &&
    new RegExp('(?:^|\\s)'+amount+' #b3tr\\b').test(visible);
  return ok?'VALID':'MISMATCH';
}

export type WalletRound = {
  round:number; closes?:string; closing?:boolean; base:string; connectUrl?:string; state:'OPEN'|'RESERVED'|'CONFIRMED';
  breakdown:{category:MultilevelCategory;baseClaimWei:string;xShareHeldWei?:string}[];
  shareResults?:{category:MultilevelCategory;amount:string;reason?:'UNSHARED'|'PRIVATE'|'DELETED'|'EDITED'|null;state:'QUEUED'|'PAID'|'RETURNED'|'REVIEW'}[];
  offers:{category:MultilevelCategory;token:string;amount:string;deadline:string;
    review?:boolean;state:'OFFERED'|'HOLDING';checkAt:string|null;link?:string}[];
};
