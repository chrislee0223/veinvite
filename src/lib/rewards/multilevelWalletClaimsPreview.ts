import {
  splitXShareWithinGross, type MultilevelCategory, type MultilevelRoundResult,
} from './multilevelRewardPolicy.ts';

const categories = ['onboarding', 'active', 'leader'] as const;
type Scope = {network: string; roundId: number};
type ConfirmedOffset = Scope & {wallet: string; outstandingWei: string};

function exact(value: string) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(value)) {
    throw new Error('INVALID_WALLET_AMOUNT');
  }
  return BigInt(value);
}

function address(wallet: string) {
  if (typeof wallet !== 'string' || !/^0x[0-9a-f]{40}$/i.test(wallet)) {
    throw new Error('INVALID_RECIPIENT');
  }
  return wallet.toLowerCase();
}

// Offline projection only. Callers supply already adjudicated, wallet-specific
// balances for this round. Never mutate the debt ledger or initiate a transfer.
export function previewWalletClaims(
  scope: Scope, round: MultilevelRoundResult, offsets: readonly ConfirmedOffset[],
) {
  if (!scope.network.trim() || !Number.isSafeInteger(scope.roundId) || scope.roundId < 1 ||
      round.roundId !== scope.roundId || round.reconciled !== true) {
    throw new Error('INVALID_CLAIM_SCOPE');
  }
  const groups = new Map<string, Record<MultilevelCategory, bigint>>();
  const seen = new Set<string>();
  let gross = 0n;
  for (const e of round.entitlements) {
    const wallet = address(e.recipientWallet);
    const id = [round.roundId,e.category,e.eventId,e.level,wallet].join(':');
    if (e.entitlementId !== id || seen.has(id) || !categories.includes(e.category)) {
      throw new Error('INVALID_OR_DUPLICATE_ENTITLEMENT');
    }
    seen.add(id);
    const group = groups.get(wallet) ?? {onboarding:0n,active:0n,leader:0n};
    const amount = exact(e.grossWei);
    group[e.category] += amount;
    groups.set(wallet,group);
    gross += amount;
  }
  if (gross !== exact(round.grossEntitlementsWei) ||
      gross + exact(round.generalReturnNextWei) !== exact(round.totalBudgetWei)) {
    throw new Error('UNBALANCED_CLAIM_INPUT');
  }
  const debts = new Map<string,bigint>();
  for (const row of offsets) {
    const wallet = address(row.wallet);
    if (row.roundId !== scope.roundId || row.network !== scope.network || debts.has(wallet)) {
      throw new Error('INVALID_OR_DUPLICATE_OFFSET_SCOPE');
    }
    debts.set(wallet,exact(row.outstandingWei));
  }
  return [...groups.keys()].sort().map(wallet => {
    const group = groups.get(wallet)!;
    const total = group.onboarding + group.active + group.leader;
    if (!total) throw new Error('ZERO_CLAIM_GROUP');
    const debt = debts.get(wallet) ?? 0n;
    const applied = debt < total ? debt : total;
    // Largest remainders first. Fixed display order breaks exact ties.
    const parts = categories.map((category,index) => ({
      category,index,amount:group[category],
      deduction:group[category]*applied/total,
      remainder:group[category]*applied%total,
    }));
    const units = applied - parts.reduce((sum,p)=>sum+p.deduction,0n);
    const ranked = [...parts].sort((a,b)=>a.remainder===b.remainder ?
      a.index-b.index : a.remainder>b.remainder ? -1 : 1);
    for (let i=0; i<Number(units); i++) ranked[i].deduction++;
    let base = 0n, held = 0n;
    const breakdown = parts.filter(p=>p.amount>0n).map(p=>{
      const split = splitXShareWithinGross((p.amount-p.deduction).toString());
      base += BigInt(split.baseClaimWei);
      held += BigInt(split.xShareHeldWei);
      return {category:p.category,grossWei:p.amount.toString(),offsetWei:p.deduction.toString(),...split};
    });
    if (base+held+applied !== total) throw new Error('UNBALANCED_WALLET_CLAIM');
    return {...scope,wallet,breakdown,offsetWei:applied.toString(),
      remainingDebtWei:(debt-applied).toString(),baseClaimWei:base.toString(),
      xShareHeldWei:held.toString(),claimable:base>0n,
      shareCategories:breakdown.filter(p=>BigInt(p.xShareHeldWei)>0n).map(p=>p.category)};
  });
}
