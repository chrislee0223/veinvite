import 'server-only';

import { supabaseAdmin } from '@/lib/supabaseServer';

export const INVITER_PAUSE_COUNT = 3;
/** The decision covers every incident recorded before it. The code keeps repeated decisions apart. */
export const inviterPauseKey = (wallet: string, latestCode: string) =>
  ['INVITER_PAUSE', wallet.toLowerCase(), latestCode].join(':');

export type PausedInviter = { wallet: string; count: number; latestCode: string; latestAt: string };

type Incident = { inviter_wallet: string; invite_code: string; recorded_at: string };

/** `resumed` holds the latest decision time of each wallet. */
export function pausedInviters(incidents: Incident[], resumed: Map<string, string>): PausedInviter[] {
  const groups = new Map<string, Map<string, Incident>>();
  for (const row of incidents) {
    const wallet = row.inviter_wallet.toLowerCase();
    const group = groups.get(wallet) ?? new Map<string, Incident>();
    const known = group.get(row.invite_code);
    if (!known || Date.parse(row.recorded_at) > Date.parse(known.recorded_at)) group.set(row.invite_code, row);
    groups.set(wallet, group);
  }
  return [...groups].flatMap(([wallet, group]) => {
    const latest = [...group.values()].sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at))[0];
    const resumedAt = resumed.get(wallet);
    if (group.size < INVITER_PAUSE_COUNT ||
        (resumedAt && Date.parse(resumedAt) >= Date.parse(latest.recorded_at))) return [];
    return [{ wallet, count: group.size, latestCode: latest.invite_code, latestAt: latest.recorded_at }];
  });
}

/** Inviters whose friends were confirmed three times or more. Only new invitations stop. */
export async function loadPausedInviters(network: string, wallet?: string): Promise<PausedInviter[]> {
  let incidents = supabaseAdmin.from('sybil_v2_inviter_incidents')
    .select('inviter_wallet,invite_code,recorded_at,sybil_v2_wallet_restrictions!inner(status)')
    .eq('network', network).eq('sybil_v2_wallet_restrictions.status', 'ACTIVE');
  if (wallet) incidents = incidents.eq('inviter_wallet', wallet.toLowerCase());
  const { data, error } = await incidents.order('recorded_at', { ascending: false }).limit(1000);
  if (error) throw error;
  if ((data ?? []).length < INVITER_PAUSE_COUNT) return [];
  const decisions = supabaseAdmin.from('sybil_v218_review_decisions').select('evidence_key,cleared_at')
    .like('evidence_key', 'INVITER_PAUSE:' + (wallet?.toLowerCase() ?? '') + '%');
  const cleared = await decisions.order('cleared_at', { ascending: true }).limit(1000);
  if (cleared.error) throw cleared.error;
  return pausedInviters(data as Incident[], new Map((cleared.data ?? [])
    .map(row => [String(row.evidence_key).split(':')[1], String(row.cleared_at)])));
}

export async function isInviterPaused(wallet: string, network: string): Promise<boolean> {
  return (await loadPausedInviters(network, wallet)).length > 0;
}

/** Store the operator's decision. The database refuses decisions on an invalidated referral, so another one of
 * the same inviter carries it. Returns false when there is none. */
export async function resumeInviter(
  inviter: PausedInviter, network: string, operatorWallet: string, reason: string,
): Promise<boolean> {
  const db = supabaseAdmin;
  const [own, invalidated] = await Promise.all([
    db.from('invitations').select('invite_code').eq('activation_network', network)
      .eq('inviter_wallet', inviter.wallet).limit(1000),
    db.from('sybil_v2_referral_invalidations').select('invite_code').eq('network', network).limit(1000),
  ]);
  if (own.error) throw own.error;
  if (invalidated.error) throw invalidated.error;
  const refused = new Set((invalidated.data ?? []).map(row => row.invite_code));
  const carrier = (own.data ?? []).find(row => !refused.has(row.invite_code));
  if (!carrier) return false;
  const { error } = await db.from('sybil_v218_review_decisions').insert({
    invite_code: carrier.invite_code, evidence_key: inviterPauseKey(inviter.wallet, inviter.latestCode),
    operator_wallet: operatorWallet, reason });
  if (error) throw error;
  return true;
}
