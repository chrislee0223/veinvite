// Pure grouping for the operator. One connected group of wallets is one case.
import { closeFamily } from './familyMoneyRules.ts';

export type HeldReferral = {
  code: string; friend: string; codes: string[]; domains: number; heldAt: string;
  line: string[]; confirmedNearby: number; canClear: boolean;
};
export type ReviewCase = {
  id: string; codes: string[]; wallets: number; heldAt: string; reasons: string[];
  advice: 'BLOCK' | 'CHECK'; adviceText: string; waiting: boolean;
};

const REASONS: Array<[RegExp, string]> = [
  [/^FAMILY_B3TR_RETURN$/u, '친구가 초대자 쪽으로 B3TR을 보냈어요'],
  [/^FAMILY_MISSION_SUPPORT$/u, '초대자가 아닌 연결된 유저가 미션 자금을 보내줬어요'],
  [/^MEMBER_MISSION_SUPPORT$/u, '다른 VeInvite 유저가 미션 자금을 보내줬어요'],
  [/^INVITER_B3TR_SUPPORT$|^RECENT_B3TR_FROM_INVITER$/u, '초대자가 B3TR을 보내줬어요'],
  [/^SHARED_B3TR_GATHERING$/u, '친구 3명 이상이 한 지갑으로 B3TR을 모았어요'],
  [/^SECURITY_CLIENT_INVITER/u, '초대자와 같은 기기를 썼어요'],
  [/^SECURITY_CLIENT/u, '다른 참여자와 같은 기기를 썼어요'],
  [/^COORDINATED_MISSION_FUNDING$|^SHARED_.*FUNDER/u, '여러 친구가 한 지갑에서 자금을 받았어요'],
  [/^HISTORICAL_SYNCHRONIZED|^MISSION_PATTERN|^HISTORICAL_REWARD_APP/u, '여러 지갑이 똑같이 움직였어요'],
  [/SINK|HUB|SWEEP|BURST|OUTFLOW|RETURN_LOOP/u, '예전에 B3TR을 한곳으로 모은 기록이 있어요'],
  [/^VEPASSPORT/u, 'VeBetterDAO가 의심하는 지갑이에요'],
];

export function plainReasons(codes: string[]): string[] {
  const found = REASONS.filter(([pattern]) => codes.some(code => pattern.test(code))).map(([, text]) => text);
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
      adviceText: confirmed > 0 ? `차단 추천: 같은 초대자의 친구 ${confirmed}명이 이미 시빌로 확정됐어요`
        : strong ? '차단 추천: 서로 다른 단서가 2가지 이상 겹쳤어요'
          : '확인 추천: 단서가 하나뿐이라 지인끼리 도운 것일 수 있어요',
      waiting: members.some(item => !item.canClear),
    };
  }).sort((a, b) => a.heldAt.localeCompare(b.heldAt));
}
