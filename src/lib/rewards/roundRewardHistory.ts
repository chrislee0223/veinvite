import type {MultilevelCategory} from './multilevelRewardPolicy.ts';

export const ROUND_REWARDS_CHANGED_EVENT='veinvite-round-rewards-changed';
export const ROUND_REWARDS_ID='round-rewards';

export type RewardPart={category:MultilevelCategory;baseClaimWei:string};
export type RoundNotice={round:number;closes:string;base:string;breakdown:RewardPart[];seen:boolean;awaitingBoundary?:boolean;lateWindow?:boolean};
export type RoundPayment={
  round:number;paidAt:string;base:string;received:string;tx:string|null;breakdown:RewardPart[];
  shares:{category:'round';amount:string;state:'PAID'|'RETURNED'|'PENDING';paidAt:string|null;tx:string|null}[];
};
export type RoundPaymentPage={rows:RoundPayment[];next:number|null};

// A cursor is a round number. Anything else is refused instead of restarting from the first page.
export function historyCursor(value:string|null):number|null|undefined {
  if(value===null) return null;
  if(!/^[1-9][0-9]{0,15}$/.test(value)) return undefined;
  const round=Number(value);
  return Number.isSafeInteger(round)?round:undefined;
}

export function noticeOpen(notice:RoundNotice|null,now:number) {
  return !!notice&&(notice.awaitingBoundary===true||Date.parse(notice.closes)>now);
}
