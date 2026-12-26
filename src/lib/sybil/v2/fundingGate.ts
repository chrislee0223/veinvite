import 'server-only';
import type { SybilV2Signal } from '@/lib/sybil/v2/policy';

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

export async function newFundingForOperatorClear(code: string, current: { completed_checks: string[] | null; updated_at: string }) {
  // A pre-vote operator decision cannot approve a later funding window.
  if (!current.completed_checks?.includes('FINALIZED_FUNDING')) return true;
  const result = await supabaseAdmin.rpc('sybil_v218_funding_check', { p_code: code });
  if (result.error || result.data?.ready !== true || !Array.isArray(result.data.matches)) {
    throw new Error('Funding clearance refresh unavailable');
  }
  if (!result.data.hold) return false;
  const funders = (result.data.matches as { funder: string }[]).map(row => row.funder);
  const newer = await supabaseAdmin.from('sybil_v218_funding_sources')
    .select('invite_code').in('funder', funders).gt('created_at', current.updated_at).limit(1);
  if (newer.error) throw newer.error;
  return !!newer.data?.length;
}

export async function assessMissionFunding(
  invitation: {
    activation_network: string | null; vote_completed: boolean; reward_status: string;
    activation_block: number | string | null; vote_completed_block: number | string | null;
    invitee_wallet: string | null; invite_code: string;
  },
  completion: number | null, protocolDestinations: Set<string>,
  completedChecks: string[], signals: SybilV2Signal[],
) {
  const normalizedCode = invitation.invite_code;
  if (!invitation.invitee_wallet) throw new Error('Missing invitee');
  const fundingRequired = invitation.activation_network === 'mainnet' &&
    invitation.vote_completed && invitation.reward_status !== 'PAID' &&
    invitation.reward_status !== 'FORFEITED';
  let funding: FundingCheck | null = null;
  if (fundingRequired && completedChecks.includes('CHAIN_FINALITY')) {
    try {
      const vote = Number(invitation.vote_completed_block);
      funding = await checkFinalizedFunding(
        normalizedCode, invitation.invitee_wallet.toLowerCase(),
        Number(invitation.activation_block), vote,
        completion ?? vote,
        protocolDestinations,
      );
      completedChecks.push('FINALIZED_FUNDING');
      if (funding.hold) {
        signals.push({ family: 'FUNDING', code: 'COORDINATED_MISSION_FUNDING',
          strength: 'HIGH', score: 60 });
      }
    } catch (error) {
      // Missing data is retryable. Neither issue a clearance nor infer abuse.
      console.error('Sybil v2.18 funding check pending', normalizedCode,
        error instanceof Error ? error.message : 'source read failed');
    }
  }
  return { funding, fundingRequired };
}
