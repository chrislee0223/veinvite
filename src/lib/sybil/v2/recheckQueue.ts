import 'server-only';

import { supabaseAdmin } from '@/lib/supabaseServer';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';

export type RecheckRow = { invite_code: string; network: string | null; checked_at: string | null };

/**
 * Unpaid referrals with complete chain scans, the longest unchecked first. Voted ones come first:
 * their rewards are decided soon, and they are due more often.
 */
export async function loadRecheckQueue(limit: number): Promise<RecheckRow[]> {
  const network = getVeBetterNetworkConfig().network;
  const read = async (voted: boolean) => {
    const query = supabaseAdmin
      .from('sybil_v2_scan_checkpoints')
      .select('invite_code,checked_at,network,invitations!inner(status,reward_status,activation_network,vote_completed)')
      .eq('network', network)
      .eq('invitations.activation_network', network)
      .in('invitations.status', ['ACTIVATING','UNDER_REVIEW','COMPLETED'])
      .not('invitations.reward_status', 'in', '(PAID,FORFEITED)')
      .eq('historical_chain_status', 'COMPLETE')
      .eq('funding_chain_status', 'COMPLETE');
    const { data, error } = await (voted
      ? query.is('invitations.vote_completed', true) : query.not('invitations.vote_completed', 'is', true))
      .order('checked_at', { ascending: true, nullsFirst: true })
      .limit(limit);
    if (error) {
      throw new Error(`Sybil v2 pre-vote assessment checkpoints could not be loaded: ${error.message}`);
    }
    return (data ?? []) as RecheckRow[];
  };
  return (await Promise.all([read(true), read(false)])).flat();
}

/** The latest of the two times. An unchanged verdict keeps its old time, the queue keeps the real one. */
export function lastCheckedAt(assessed: number, checked: string | null): number {
  const times = [assessed, Date.parse(checked ?? '')].filter(Number.isFinite);
  return times.length ? Math.max(...times) : Number.NaN;
}

/** Without this an unchanged referral stays due and keeps every other one waiting. */
export async function markRechecked(inviteCode: string): Promise<void> {
  const { error } = await supabaseAdmin.from('sybil_v2_scan_checkpoints')
    .update({ checked_at: new Date().toISOString() })
    .eq('invite_code', inviteCode)
    .eq('historical_chain_status', 'COMPLETE')
    .eq('funding_chain_status', 'COMPLETE');
  if (error) throw new Error(`Sybil recheck time could not be saved: ${error.message}`);
}
