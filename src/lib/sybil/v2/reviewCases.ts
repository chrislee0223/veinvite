// Pure grouping for the operator. One connected group of wallets is one case.
import { closeFamily } from './familyMoneyRules.ts';

export type HeldReferral = {
  code: string; friend: string; codes: string[]; domains: number; heldAt: string;
  line: string[]; confirmedNearby: number; canClear: boolean;
};
export type ReviewCase = {
  id: string; codes: string[]; wallets: number; heldAt: string; reasons: string[];
  advice: 'BLOCK' | 'CHECK'; adviceText: string; waiting: boolean;
  /** Wallets changed on one browser within minutes. Shown first. */
  quick: boolean;
};

/** One judgement the announced rules made alone, or a request for another look. */
/** Money to send back to an inviter by hand. */
export type RewardRefund = { code: string; wallet: string; wei: string };

export type AutomaticCase = {
  code: string; wallet: string; reasons: string[]; at: string; automatic: boolean;
  request: { id: string; revision: number; text: string; at: string } | null;
};

const QUICK = 'SHARED_BROWSER_QUICK';
const REASONS: Array<[RegExp, string]> = [
  [/^SHARED_BROWSER_QUICK$/u, '같은 브라우저에서 10분 안에 지갑을 바꿔 썼어요'],
  [/^SHARED_BROWSER$/u, '다른 참여자와 같은 브라우저를 썼어요'],
  [/^FRIENDS_PAID_IN_A_ROW$/u, '한 유저가 여러 피초대자에게 잇따라 보내고, 그들이 같이 투표했어요'],
  [/^MOVED_TOGETHER$/u, '초대자나 같은 초대자의 다른 피초대자와 여러 날 나란히 같은 앱을 썼어요'],
  [/^MISSIONS_TOGETHER$/u, '같은 초대자의 피초대자와 거의 동시에 같은 미션을 했어요'],
  [/^INVITER_PAID_AFTER_VOTE$/u, '투표가 끝난 뒤에 초대자가 B3TR, VET 또는 VOT3를 보냈어요'],
  [/^INVITER_B3TR_REPEATED$/u, '초대자가 여러 피초대자에게 B3TR을 보냈어요'],
  [/^INVITER_RETURN$/u, '피초대자가 초대자에게 코인을 보냈어요'],
  [/^UPLINE_RETURN$/u, '피초대자가 초대자보다 위에 있는 유저에게 B3TR을 보냈어요'],
  [/^FAMILY_B3TR_RETURN$/u, '피초대자가 초대자 쪽으로 B3TR을 보냈어요'],
  [/^INVITEE_COIN_RETURN$/u, '피초대자가 초대자에게 VTHO, VET 또는 VOT3를 보냈어요'],
  [/^FAMILY_MISSION_SUPPORT$/u, '초대자가 아닌 연결된 유저가 미션 자금을 보내줬어요'],
  [/^MEMBER_MISSION_SUPPORT$/u, '다른 VeInvite 유저가 미션 자금을 보내줬어요'],
  [/^INVITER_B3TR_SUPPORT$|^RECENT_B3TR_FROM_INVITER$/u, '초대자가 B3TR을 보내줬어요'],
  [/^SHARED_B3TR_GATHERING$/u, '여러 피초대자가 거의 동시에 한 지갑으로 B3TR을 모았어요'],
  [/^SECURITY_CLIENT_INVITER/u, '초대자와 같은 기기를 썼어요'],
  [/^SECURITY_CLIENT/u, '다른 참여자와 같은 기기를 썼어요'],
  [/^COORDINATED_MISSION_FUNDING$|^SHARED_.*FUNDER/u, '여러 피초대자가 한 지갑에서 자금을 받았어요'],
  [/^HISTORICAL_SYNCHRONIZED|^MISSION_PATTERN|^HISTORICAL_REWARD_APP/u, '여러 지갑이 똑같이 움직였어요'],
  [/SINK|HUB|SWEEP|BURST|OUTFLOW|RETURN_LOOP/u, '예전에 B3TR을 한곳으로 모은 기록이 있어요'],
  [/^VEPASSPORT/u, 'VeBetterDAO가 의심하는 지갑이에요'],
];

export function plainReasons(codes: string[]): string[] {
  const shown = codes.includes(QUICK) ? codes.filter(code => code !== 'SHARED_BROWSER') : codes;
  const found = REASONS.filter(([pattern]) => shown.some(code => pattern.test(code))).map(([, text]) => text);
  return found.length ? found.slice(0, 3) : ['자동 검사에서 확인이 필요하다고 나왔어요'];
}

export function groupCases(held: HeldReferral[]): ReviewCase[] {
  const groups: HeldReferral[][] = [];
  for (const item of held) {
    const near = groups.filter(group => group.some(other => closeFamily(item.line, other.line)));
    const merged = [item, ...near.flat()];
    for (const group of near) groups.splice(groups.indexOf(group), 1);
    groups.push(merged);
  }
  return groups.map(group => {
    const members = [...group].sort((a, b) => a.heldAt.localeCompare(b.heldAt));
    const confirmed = Math.max(...members.map(item => item.confirmedNearby));
    const strong = confirmed > 0 || members.every(item => item.domains >= 2);
    return {
      id: members[0].code, codes: members.map(item => item.code),
      wallets: new Set(members.map(item => item.friend)).size, heldAt: members[0].heldAt,
      reasons: plainReasons(members.flatMap(item => item.codes)),
      advice: strong ? 'BLOCK' as const : 'CHECK' as const,
      adviceText: confirmed > 0 ? `차단 추천: 같은 초대자의 시빌 피초대자 ${confirmed}명`
        : strong ? '차단 추천: 서로 다른 단서 2가지 이상'
          : '확인 추천: 단서가 하나뿐이에요',
      quick: members.some(item => item.codes.includes(QUICK)),
      waiting: members.some(item => !item.canClear),
    };
  }).sort((a, b) => Number(b.quick) - Number(a.quick) || a.heldAt.localeCompare(b.heldAt));
}
