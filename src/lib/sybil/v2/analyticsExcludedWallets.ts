import 'server-only';

import { supabaseAdmin } from '@/lib/supabaseServer';
import { normalizeWallet, unique } from '@/lib/sybil/v2/pipelinePrimitives';

export async function loadAnalyticsExcludedWallets(
  wallets: string[],
): Promise<Set<string>> {
  const normalized = unique(
    wallets
      .filter(Boolean)
      .map((wallet) => normalizeWallet(wallet)),
  );
  if (normalized.length === 0) return new Set<string>();

  const { data, error } = await supabaseAdmin
    .from('analytics_excluded_wallets')
    .select('wallet_address')
    .eq('active', true)
    .in('wallet_address', normalized);

  if (error) {
    throw new Error(
      `Sybil analytics-exclusion lookup failed: ${error.message}`,
    );
  }

  return new Set(
    (data ?? [])
      .map((row) =>
        typeof row.wallet_address === 'string'
          ? normalizeWallet(row.wallet_address)
          : null,
      )
      .filter((wallet): wallet is string => Boolean(wallet)),
  );
}
