import 'server-only';

import { supabaseAdmin } from '@/lib/supabaseServer';

export const INVITER_PAUSE_COUNT = 3;
export const inviterPauseKey = (wallet: string) => 'INVITER_PAUSE:' + wallet.toLowerCase();

export type PausedInviter = { wallet: string; count: number; latestCode: string; latestAt: string };

type Incident = { inviter_wallet: string; invite_code: string; recorded_at: string };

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
    const resumedAt = resumed.get(inviterPauseKey(wallet));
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
  let decisions = supabaseAdmin.from('sybil_v218_review_decisions').select('evidence_key,cleared_at');
  decisions = wallet ? decisions.eq('evidence_key', inviterPauseKey(wallet))
    : decisions.like('evidence_key', 'INVITER_PAUSE:%');
  const cleared = await decisions.order('cleared_at', { ascending: true }).limit(1000);
  if (cleared.error) throw cleared.error;
  return pausedInviters(data as Incident[], new Map((cleared.data ?? [])
    .map(row => [String(row.evidence_key), String(row.cleared_at)])));
}

export async function isInviterPaused(wallet: string, network: string): Promise<boolean> {
  return (await loadPausedInviters(network, wallet)).length > 0;
}
