import 'server-only';

import { supabaseAdmin } from '@/lib/supabaseServer';
import { readPostVoteFundingObservation } from '@/lib/sybil/v2/postVoteFunding';
import { SYBIL_V2_ANALYZER_VERSION } from '@/lib/sybil/v2/version';

export type FundingCheck = { ready: true; hold: boolean; matches: unknown[] };

export async function checkFinalizedFunding(
  code: string,
  wallet: string,
  activation: number,
  vote: number,
  completion: number,
  excluded: Set<string>,
): Promise<FundingCheck> {
  if (![activation, vote, completion].every(n => Number.isSafeInteger(n) && n > 0) ||
      activation > vote || vote > completion) {
    throw new Error('Invalid funding checkpoint');
  }
  const key = ['v218', code, wallet, activation, vote, completion].join(':');
  const db = supabaseAdmin;
  const { data: existing, error } = await db.from('sybil_v2_evidence_records')
    .select('id').eq('network', 'mainnet').eq('dedupe_key', key).maybeSingle();
  if (error) throw error;
  if (!existing) {
    const snapshot = await readPostVoteFundingObservation({
      walletAddress: wallet, network: 'mainnet', activationBlock: activation,
      voteBlock: completion, protocolSources: excluded,
    });
    if (snapshot.sourcesTruncated || snapshot.sources.length !== snapshot.sourceCount) {
      throw new Error('Incomplete funding source list');
    }
    const result = await db.from('sybil_v2_evidence_records').upsert({
      invite_code: code, network: 'mainnet', subject_wallet: wallet,
      evidence_family: 'FUNDING', signal_code: 'V218_FUNDING_COMPLETE',
      strength: 'INFO', score: 0, observed_block: completion,
      analyzer_version: SYBIL_V2_ANALYZER_VERSION,
      evidence: { ...snapshot, voteBlock: vote }, dedupe_key: key,
    }, { onConflict: 'dedupe_key', ignoreDuplicates: true });
    if (result.error) throw result.error;
  }
  // Immutable chain evidence may be reused. The peer set can change on each call.
  const result = await db.rpc('sybil_v218_funding_check', { p_code: code });
  const check = result.data;
  if (result.error || check?.ready !== true || typeof check.hold !== 'boolean' ||
      !Array.isArray(check.matches) || check.hold !== (check.matches.length > 0)) {
    throw new Error('Funding peer check unavailable');
  }
  return { ready: true, hold: check.hold, matches: check.matches };
}
