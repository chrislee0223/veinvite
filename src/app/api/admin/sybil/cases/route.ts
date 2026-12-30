import { NextRequest, NextResponse } from 'next/server';

import { enforceRateLimits } from '@/lib/rateLimitServer';
import { canOperateVeInviteRewards, readVeInviteRewardPoolStatus } from '@/lib/rewards/onchainPool';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { FAMILY_DEPTH } from '@/lib/sybil/v2/familyMoneyRules';
import { confirmRefund, keepAutomaticCase, loadAutomaticCases, loadRefunds, undoAutomaticCase } from '@/lib/sybil/v2/automaticCases';
import { loadPausedInviters, resumeInviter } from '@/lib/sybil/v2/inviterPause';
import { groupCases, type HeldReferral } from '@/lib/sybil/v2/reviewCases';
import { requireWalletSession, WalletAuthenticationError } from '@/lib/walletAuthServer';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow, noarchive' };
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: HEADERS });
const list = (value: unknown) => Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];

async function operator(request: NextRequest) {
  const session = await requireWalletSession({ request });
  const pool = await readVeInviteRewardPoolStatus();
  return canOperateVeInviteRewards(session.walletAddress, pool)
    ? { wallet: session.walletAddress.toLowerCase(), network: pool.network } : null;
}

function failed(error: unknown) {
  if (error instanceof WalletAuthenticationError) return reply({ error: error.message }, error.status);
  console.error('Sybil case list failed:', error);
  return reply({ error: '검토 목록을 불러오지 못했습니다.' }, 503);
}

/** One query per step of the referral line, whatever the number of cases. */
async function lines(wallets: string[], network: string) {
  const result = new Map(wallets.map(wallet => [wallet, [wallet]]));
  for (let step = 0; step < FAMILY_DEPTH; step += 1) {
    const tips = [...new Set([...result.values()].filter(line => line.length === step + 1).map(line => line[step]))];
    if (!tips.length) break;
    const { data, error } = await supabaseAdmin.from('invitations').select('invitee_wallet,inviter_wallet')
      .eq('activation_network', network).in('invitee_wallet', tips);
    if (error) throw error;
    const parents = new Map((data ?? []).map(row =>
      [String(row.invitee_wallet).toLowerCase(), String(row.inviter_wallet).toLowerCase()]));
    for (const line of result.values()) {
      const parent = line.length === step + 1 ? parents.get(line[step]) : undefined;
      if (parent && !line.includes(parent)) line.push(parent);
    }
  }
  return result;
}

export async function GET(request: NextRequest) {
  try {
    const owner = await operator(request);
    if (!owner) return reply({ error: 'Operator wallet required.' }, 403);
    const db = supabaseAdmin;
    const held = await db.from('operator_sybil_v2_operator_action_candidates')
      .select('invite_code,reason_codes,evidence_summary,required_checks,completed_checks,first_held_at,updated_at')
      .eq('network', owner.network).order('updated_at', { ascending: true }).limit(100);
    if (held.error) throw held.error;
    const rows = held.data ?? [];
    const [paused, automatic, refunds] = await Promise.all([
      loadPausedInviters(owner.network), loadAutomaticCases(owner.network), loadRefunds()]);
    if (!rows.length) return reply({ cases: [], paused, automatic, refunds });

    const invites = await db.from('invitations').select('invite_code,invitee_wallet,inviter_wallet')
      .in('invite_code', rows.map(row => row.invite_code));
    if (invites.error) throw invites.error;
    const byCode = new Map((invites.data ?? []).map(row => [row.invite_code, row]));
    const friends = [...byCode.values()].map(row => String(row.invitee_wallet).toLowerCase());
    const [families, incidents] = await Promise.all([
      lines(friends, owner.network),
      db.from('sybil_v2_inviter_incidents')
        .select('inviter_wallet,invite_code,sybil_v2_wallet_restrictions!inner(status)')
        .eq('network', owner.network).eq('sybil_v2_wallet_restrictions.status', 'ACTIVE')
        .in('inviter_wallet', [...new Set([...byCode.values()].map(row => String(row.inviter_wallet).toLowerCase()))])
        .limit(1000),
    ]);
    if (incidents.error) throw incidents.error;
    const confirmed = new Map<string, Set<string>>();
    for (const row of incidents.data ?? []) {
      const codes = confirmed.get(row.inviter_wallet) ?? new Set<string>();
      confirmed.set(row.inviter_wallet, codes.add(row.invite_code));
    }
    const items = rows.flatMap((row): HeldReferral[] => {
      const invite = byCode.get(row.invite_code);
      if (!invite) return [];
      const friend = String(invite.invitee_wallet).toLowerCase();
      const done = new Set(list(row.completed_checks));
      return [{ code: row.invite_code, friend, codes: list(row.reason_codes),
        domains: list((row.evidence_summary as Record<string, unknown> | null)?.strongEvidenceDomains).length,
        heldAt: String(row.first_held_at ?? row.updated_at), line: families.get(friend) ?? [friend],
        confirmedNearby: confirmed.get(String(invite.inviter_wallet).toLowerCase())?.size ?? 0,
        canClear: list(row.required_checks).every(check => check === 'CHAIN_FINALITY' || done.has(check)) }];
    });
    return reply({ cases: groupCases(items), paused, automatic, refunds });
  } catch (error) {
    return failed(error);
  }
}

/** Take back or keep one automatic judgement, or note that its money was sent back. */
async function decideAutomatic(request: NextRequest, body: Record<string, unknown>) {
  const code = typeof body.code === 'string' ? body.code : '';
  if (!/^[A-HJ-NP-Z2-9]{7}$/u.test(code)) return reply({ error: '요청을 확인하지 못했어요.' }, 400);
  try {
    const owner = await operator(request);
    if (!owner) return reply({ error: 'Operator wallet required.' }, 403);
    const limited = await enforceRateLimits([{ scope: 'sybil_automatic_decision', subject: owner.wallet,
      limit: 120, windowSeconds: 3600 }]);
    if (limited) return limited;
    if (body.intent === 'REFUND_SENT') {
      return await confirmRefund(code) ? reply({ done: true })
        : reply({ error: '상태가 바뀌었어요. 새로고침해 주세요.' }, 409);
    }
    const current = (await loadAutomaticCases(owner.network)).find(item => item.code === code && item.automatic);
    if (!current || (body.intent === 'KEEP_AUTOMATIC' && current.request?.id !== body.requestId)) {
      return reply({ error: '상태가 바뀌었어요. 새로고침해 주세요.' }, 409);
    }
    const problem = body.intent === 'UNDO_AUTOMATIC' ? await undoAutomaticCase(code, owner.wallet)
      : await keepAutomaticCase(current.request!, owner.network, owner.wallet);
    return problem ? reply({ error: problem }, 409) : reply({ done: true });
  } catch (error) {
    return failed(error);
  }
}

/** Let one paused inviter invite again. A later confirmed case pauses the wallet again. */
export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== request.nextUrl.origin) return reply({ error: 'Invalid request origin.' }, 403);
  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return reply({ error: 'Invalid JSON.' }, 400);
  }
  if (body?.intent === 'UNDO_AUTOMATIC' || body?.intent === 'KEEP_AUTOMATIC' ||
      body?.intent === 'REFUND_SENT') return decideAutomatic(request, body);
  const wallet = typeof body?.wallet === 'string' ? body.wallet.toLowerCase() : '';
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (body?.intent !== 'RESUME_INVITER' || !/^0x[0-9a-f]{40}$/u.test(wallet) ||
      reason.length < 12 || reason.length > 500) {
    return reply({ error: '이유를 12자 이상 적어 주세요.' }, 400);
  }
  try {
    const owner = await operator(request);
    if (!owner) return reply({ error: 'Operator wallet required.' }, 403);
    const limited = await enforceRateLimits([{ scope: 'sybil_inviter_resume', subject: owner.wallet,
      limit: 30, windowSeconds: 3600 }]);
    if (limited) return limited;
    const [current] = await loadPausedInviters(owner.network, wallet);
    if (!current || current.latestCode !== body.latestCode) {
      return reply({ error: '상태가 바뀌었어요. 새로고침해 주세요.' }, 409);
    }
    if (!await resumeInviter(current, owner.network, owner.wallet, reason)) {
      return reply({ error: '이 초대자는 모든 초대가 무효 처리되어 다시 허용할 수 없어요.' }, 409);
    }
    return reply({ resumed: true });
  } catch (error) {
    return failed(error);
  }
}
