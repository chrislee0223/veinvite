import 'server-only';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';
import { submittedPayoutStallCutoff, type StalledSubmittedPayout } from './submittedPayoutLiveness';

export async function readStalledSubmittedPayout(): Promise<StalledSubmittedPayout | null> {
  const { network } = getVeBetterNetworkConfig();
  const { data, error } = await supabaseAdmin
    .from('reward_payout_transaction_submissions')
    .select('round_id, tx_id, registered_at, reward_rounds!inner(status,network)')
    .eq('network', network)
    .eq('reward_rounds.network', network)
    .in('reward_rounds.status', ['CREATED', 'PAYING'])
    .lte('registered_at', submittedPayoutStallCutoff(Date.now()))
    .order('registered_at', { ascending: true })
    .order('round_id', { ascending: true })
    .limit(1)
    .abortSignal(AbortSignal.timeout(8_000))
    .maybeSingle();
  if (error) throw new Error('Submitted payout liveness read failed: ' + error.message);
  if (!data) return null;
  const roundId = String(data.round_id);
  if (!/^[1-9]\d*$/.test(roundId) || !/^0x[0-9a-f]{64}$/.test(data.tx_id) ||
      typeof data.registered_at !== 'string' || Number.isNaN(Date.parse(data.registered_at))) {
    throw new Error('Submitted payout liveness evidence is malformed');
  }
  return { roundId, txId: data.tx_id, registeredAt: data.registered_at };
}
