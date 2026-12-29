import type { SupabaseClient } from '@supabase/supabase-js';

// The view does not exist until its database file has been run.
const NOT_INSTALLED = new Set(['PGRST205', '42P01']);

/** Asks the database to apply its own rule to each finding. It checks every fact again under its locks. */
export async function applyInviterReturns(db: Pick<SupabaseClient, 'from' | 'rpc'>): Promise<Record<string, number>> {
  const found = await db.from('sybil_inviter_return_findings').select('invite_code').order('last_at').limit(50);
  if (found.error) {
    if (NOT_INSTALLED.has(found.error.code)) return {};
    throw new Error('Inviter return findings could not be read: ' + found.error.message);
  }
  const results: Record<string, number> = {};
  const failures: string[] = [];
  for (const { invite_code: code } of found.data ?? []) {
    const { data, error } = await db.rpc('apply_sybil_inviter_return', { p_code: code });
    if (error) failures.push(String(code));
    else results[String(data)] = (results[String(data)] ?? 0) + 1;
  }
  if (failures.length) throw new Error('Inviter return rule failed for ' + failures.length);
  if (Object.keys(results).length) console.info('Inviter return rule', results);
  return results;
}
