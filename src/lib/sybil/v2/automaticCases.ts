import 'server-only';

import { supabaseAdmin } from '@/lib/supabaseServer';
import { syncRewardOffsets } from '@/lib/sybil/v2/automaticRules';
import { plainReasons, type AutomaticCase, type RewardRefund } from '@/lib/sybil/v2/reviewCases';

const UNDO_REASON = '운영자가 직접 확인한 뒤 자동 판정을 되돌렸습니다. 정상 참여자로 확인했습니다.';
const KEEP_REASON = '운영자가 직접 확인했고 규칙에 어긋난 활동이 맞아 판정을 그대로 두었습니다.';
const texts = (value: unknown) => Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];

/** Judgements made by the announced rules that still stand, and every open request. Requests come first. */
export async function loadAutomaticCases(network: string): Promise<AutomaticCase[]> {
  const db = supabaseAdmin;
  const [judged, asked] = await Promise.all([
    db.from('sybil_v2_wallet_restrictions').select('wallet_address,related_invite_code,reason_codes,evidence_summary,imposed_at')
      .eq('network', network).eq('status', 'ACTIVE').contains('reason_codes', JSON.stringify(['AUTO_CONDUCT_RESTRICTION']))
      .order('imposed_at', { ascending: false }).limit(200),
    db.from('sybil_v2_appeal_requests').select('id,invite_code,wallet_address,assessment_revision,explanation,created_at')
      .eq('network', network).eq('status', 'PENDING').order('created_at', { ascending: true }).limit(100),
  ]);
  if (judged.error) throw judged.error;
  if (asked.error) throw asked.error;
  const requests = new Map((asked.data ?? []).map(row => [String(row.invite_code), {
    wallet: String(row.wallet_address), request: { id: String(row.id), revision: Number(row.assessment_revision),
      text: String(row.explanation), at: String(row.created_at) } }]));
  const cases = (judged.data ?? []).map((row): AutomaticCase => ({
    code: String(row.related_invite_code), wallet: String(row.wallet_address), at: String(row.imposed_at), automatic: true,
    reasons: plainReasons(texts((row.evidence_summary as Record<string, unknown> | null)?.rules)),
    request: requests.get(String(row.related_invite_code))?.request ?? null }));
  const known = new Set(cases.map(item => item.code));
  for (const [code, { wallet, request }] of requests) {
    if (!known.has(code)) cases.push({ code, wallet, at: request.at, automatic: false, reasons: [], request });
  }
  return cases.sort((a, b) => Number(Boolean(b.request)) - Number(Boolean(a.request)));
}

/** Returns what to tell the operator when it could not be done. */
export async function undoAutomaticCase(code: string, operator: string): Promise<string | null> {
  const { error } = await supabaseAdmin.rpc('undo_sybil_auto_rule', {
    p_code: code, p_reason: UNDO_REASON, p_operator: operator });
  if (!error) {
    // The next check cancels it too, a few minutes later.
    await syncRewardOffsets(supabaseAdmin).catch(problem => console.error(problem));
    return null;
  }
  if (error.message.includes('AUTO_RULE_NO_FREE_PLACE')) {
    return '초대자의 자리 2개가 모두 다른 피초대자로 차 있어요. 한 자리가 비면 다시 눌러 주세요.';
  }
  if (/AUTO_RULE_NOT_ACTIVE|STATE_CHANGED/u.test(error.message)) return '상태가 바뀌었어요. 새로고침해 주세요.';
  throw error;
}

/** Already taken when a judgement was undone. A person sends it back. */
export async function loadRefunds(): Promise<RewardRefund[]> {
  const { data, error } = await supabaseAdmin.from('sybil_reward_debts').select('invite_code,wallet,refund_wei::text')
    .gt('refund_wei', 0).is('refunded_at', null).order('cancelled_at').limit(100);
  if (error?.code === 'PGRST205' || error?.code === '42P01') return [];
  if (error) throw error;
  return (data ?? []).map(row => ({ code: String(row.invite_code), wallet: String(row.wallet), wei: String(row.refund_wei) }));
}

export async function confirmRefund(code: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc('confirm_sybil_reward_refund', { p_code: code });
  if (error) throw error;
  return data === true;
}

export async function keepAutomaticCase(
  request: { id: string; revision: number }, network: string, operator: string,
): Promise<string | null> {
  const { error } = await supabaseAdmin.rpc('close_sybil_v2_owner_appeal', {
    p_appeal_id: request.id, p_network: network, p_expected_revision: request.revision,
    p_operator_wallet: operator, p_outcome: 'UPHELD_RESTRICTION', p_reason: KEEP_REASON });
  if (!error) return null;
  if (/SYBIL_APPEAL_/u.test(error.message)) return '상태가 바뀌었어요. 새로고침해 주세요.';
  throw error;
}
