import type { SupabaseClient } from '@supabase/supabase-js';

import { readLimits, type Rules } from './familyMoneyRules.ts';

// The tables do not exist until their database file has been run.
const NOT_INSTALLED = new Set(['PGRST205', '42P01']);
const APPLIED = ['RESTRICTED', 'INVALIDATED'];

/** The rules count only what happened after they were announced. Null means they are not switched on. */
export async function loadAutomaticRules(db: Pick<SupabaseClient, 'from'>): Promise<Rules | null> {
  const { data, error } = await db.from('sybil_auto_rule').select('enabled,started_at,limits').limit(1);
  if (error) {
    if (NOT_INSTALLED.has(error.code)) return null;
    throw new Error('Automatic rules could not be read: ' + error.message);
  }
  const row = data?.[0];
  const since = Date.parse(String(row?.started_at));
  return row?.enabled === true && Number.isFinite(since) ? { since, limits: readLimits(row.limits) } : null;
}

const tellOperator = async (codes: string[]) =>
  (await import('@/lib/monitoring/operatorAlert')).notifyOperator(codes);

const watchOlder = async () => {
  await (await import('./familyMoney')).watchOlderFriends(Date.now());
};

/** What an inviter was paid for a friend judged later is taken from new rewards. An undo cancels what is still open. */
export async function syncRewardOffsets(db: Pick<SupabaseClient, 'rpc'>): Promise<void> {
  const { error } = await db.rpc('sync_sybil_reward_debts');
  if (error && error.code !== 'PGRST202') throw new Error('Reward offsets failed: ' + error.message);
}

/** Asks the database to apply its own rules to each finding. It checks every fact again under its locks. */
export async function applyAutomaticRules(
  db: Pick<SupabaseClient, 'from' | 'rpc'>, notify = tellOperator, watch = watchOlder,
): Promise<Record<string, number>> {
  const found = await db.from('sybil_auto_findings').select('invite_code').order('last_at').limit(50);
  if (found.error) {
    if (NOT_INSTALLED.has(found.error.code)) return {};
    throw new Error('Automatic findings could not be read: ' + found.error.message);
  }
  const results: Record<string, number> = {};
  const failures: string[] = [];
  for (const { invite_code: code } of found.data ?? []) {
    const { data, error } = await db.rpc('apply_sybil_auto_rule', { p_code: code });
    if (error) failures.push(String(code));
    else results[String(data)] = (results[String(data)] ?? 0) + 1;
  }
  if (APPLIED.some(result => results[result])) await notify(['SYBIL_AUTOMATIC']);
  await syncRewardOffsets(db);
  await watch();
  if (failures.length) throw new Error('Automatic rules failed for ' + failures.length);
  if (Object.keys(results).length) console.info('Automatic rules', results);
  return results;
}
