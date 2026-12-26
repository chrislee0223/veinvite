import 'server-only';

export type LedgerNetwork = 'mainnet' | 'testnet' | 'testnet-staging';

/**
 * The live app uses the five-level ledger only with its own switch, on its own database.
 * The database has a second switch: the ledger refuses every call until an operator turns it on.
 */
function liveLedger() {
  const configured = process.env.VECHAIN_NETWORK;
  return process.env.VERCEL_ENV === 'production' &&
    process.env.VEINVITE_FIVE_LEVEL_LIVE_ENABLED === 'true' &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://upfjvkidaqtnbmmnhupz.supabase.co' &&
    (!configured || configured === 'main' || configured === 'mainnet');
}

export function previewClaimNetwork(): LedgerNetwork | null {
  if (liveLedger()) return 'mainnet';
  const network = process.env.VECHAIN_NETWORK;
  if (process.env.VERCEL_ENV === 'preview' &&
      process.env.VEINVITE_MULTILEVEL_PREVIEW_SETTLEMENT_REHEARSAL_ENABLED === 'true' &&
      process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://bpppslplhmppxzvdkwxs.supabase.co' &&
      (network === 'testnet' || network === 'testnet-staging')) return network;
  return null;
}

/** One claim per wallet and round. The live ledger has no other form. */
export function groupedClaims() {
  return liveLedger() || process.env.VEINVITE_PREVIEW_WALLET_ROUNDS_V2 === 'true';
}

/** Test tools never run against the live ledger, whatever else is configured. */
export function rehearsalNetwork() {
  const network = previewClaimNetwork();
  return network === 'mainnet' ? null : network;
}

const workers = {
  POOL: ['VEINVITE_FIVE_LEVEL_POOL_ENABLED', 'VEINVITE_PREVIEW_POOL_WATCH_ENABLED'],
  SETTLEMENT: ['VEINVITE_FIVE_LEVEL_SETTLEMENT_ENABLED', 'VEINVITE_PREVIEW_SETTLEMENT_WORKER_ENABLED'],
  X: ['VEINVITE_FIVE_LEVEL_X_ENABLED', 'VEINVITE_PREVIEW_X_WORKER_ENABLED'],
} as const;

/** Each worker has its own switch, and a test switch never starts a live worker. */
export function ledgerWorkerEnabled(worker: keyof typeof workers) {
  const network = previewClaimNetwork();
  if (!network) return false;
  return process.env[workers[worker][network === 'mainnet' ? 0 : 1]] === 'true';
}
