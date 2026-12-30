/** The announced rule behind an automatic restriction, in the few words the person needs. Nothing about other wallets. */
export type RestrictionCause = 'COINS' | 'FUNDED' | 'GATHERING' | 'BROWSER' | 'TOGETHER';

// The first match is shown. What the person did alone comes before what several wallets did.
const CAUSES: [string, RestrictionCause][] = [
  ['INVITER_RETURN', 'COINS'], ['UPLINE_RETURN', 'COINS'], ['SHARED_B3TR_GATHERING', 'GATHERING'],
  ['SHARED_BROWSER', 'BROWSER'], ['INVITER_B3TR_REPEATED', 'FUNDED'], ['INVITER_PAID_AFTER_VOTE', 'FUNDED'],
  ['FRIENDS_PAID_IN_A_ROW', 'TOGETHER'], ['MOVED_TOGETHER', 'TOGETHER'],
];

export function restrictionCause(evidence: unknown): RestrictionCause | null {
  const rules = (evidence as { rules?: unknown } | null)?.rules;
  return Array.isArray(rules) ? CAUSES.find(([rule]) => rules.includes(rule))?.[1] ?? null : null;
}
