// Prints the SQL that would install the five-level ledger in the live database, switched off.
// It reads the reviewed test files and changes only the network, the schema name and the switch, so the
// live ledger cannot drift from the one that was tested. Applies nothing and needs no credentials.
// Usage: node scripts/build-five-level-live-sql.mjs > five-level-live.sql
// Later changes to an installed ledger, in one transaction:
//   node scripts/build-five-level-live-sql.mjs <staged file name> [<staged file name> ...] > change.sql
import {readFileSync, realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const folder = new URL('../docs/staged-sql/', import.meta.url);
const read = name => readFileSync(new URL(name + '.sql', folder), 'utf8');

export const LEDGER_FILES = [
  '20261119_multilevel_private_ledger_preview_v1',
  '20261119_multilevel_claim_integrity_preview_v1',
  '20261119_multilevel_carry_audit_preview_v1',
  '20261119_multilevel_round_sealing_preview_v1',
  '20261119_multilevel_chain_observation_bridge_preview_v1',
  '20261119_multilevel_atomic_settlement_rehearsal_preview_v1',
  '20261119_multilevel_exact_distribution_guard_preview_v1',
  '20261119_multilevel_stage_index_hardening_preview_v1',
  '20261119_multilevel_active_upline_proof_preview_v1',
  '20261211_multilevel_transfer_preview_v1',
  '20261212_multilevel_x_preview_v1',
  '20261212_multilevel_history_preview_v1',
  '20261224_multilevel_seal_statistics_preview_v2',
  '20261218_multilevel_wallet_preview_v2',
  '20261220_multilevel_workers_preview_v2',
  '20261220_multilevel_wallet_share_status_preview_v2',
  '20261220_multilevel_independent_transfers_preview_v2',
  '20261221_multilevel_x_evidence_preview_v2',
  '20261221_multilevel_pool_status_preview_v2',
  '20261221_multilevel_expiry_preview_v2',
  '20261224_multilevel_round_views_preview_v2',
  '20261119_multilevel_readonly_review_packets_preview_v1',
  '20261224_multilevel_legacy_overlap_preview_v2',
  '20261224_multilevel_post_lock_preview_v2',
  '20261224_multilevel_reward_notice_preview_v2',
  '20261224_multilevel_share_search_preview_v2',
  '20261119_multilevel_review_accept_new_onboarding_preview_v1',
  '20261225_multilevel_settlement_preview_v2',
  '20261225_multilevel_live_results_preview_v2',
  '20261225_multilevel_place_fill_preview_v2',
  '20261226_multilevel_arrived_preview_v2',
  '20261227_multilevel_leader_activity_preview_v2',
  '20261228_multilevel_existing_members_preview_v2',
  '20261229_multilevel_early_pool_preview_v2',
  '20261230_multilevel_share_on_arrival_preview_v2',
  '20261231_multilevel_inviter_place_preview_v2',
  '20261231_multilevel_totals_preview_v2',
  '20270101_multilevel_friend_activity_preview_v2',
  '20270102_multilevel_every_login_place_preview_v2',
  '20270103_multilevel_one_share_preview_v2',
  '20270104_multilevel_connectionless_share_preview_v2',
  '20270105_multilevel_payout_recovery_preview_v2',
  '20270106_multilevel_settlement_recovery_preview_v2',
];
export const CUTOVER_FILES = [
  '20261224_multilevel_legacy_reward_cutover_v1',
  '20261224_multilevel_returning_close_v1',
];
const BRIDGE_FILE = '20261225_five_level_live_bridge_v1';
/** Written for the live database only. */
export const LIVE_FILES = [BRIDGE_FILE, '20261229_five_level_saved_money_live_v1'];

/** Test wording to live wording. Also used on the test fixtures, so both are rehearsed the same way. */
export function toLive(sql) {
  return sql
    .replace(/'mainnet','testnet','testnet-staging'/g, "'mainnet'")
    .replace(/'testnet','testnet-staging'/g, "'mainnet'")
    // The install guards ask "is the test network on and the live one off". Swap both sides.
    .replace(/enabled_v2\('(testnet|mainnet)'\)/g, (_, net) => `enabled_v2('${net === 'mainnet' ? 'testnet' : 'mainnet'}')`)
    .replace(/veinvite_multilevel_staging/g, 'veinvite_five_level')
    .replace(/RAISE EXCEPTION 'STAGING_ONLY'/g, "RAISE EXCEPTION 'LEDGER_NOT_LIVE'")
    .replace(/'STAGING_ONLY'/g, "'LIVE'");
}

function replaceOnce(sql, from, to) {
  const parts = sql.split(from);
  if (parts.length !== 2) throw new Error('EXPECTED_ONE_MATCH ' + from.slice(0, 60));
  return parts.join(to);
}

function part(name) {
  // One surrounding transaction, so a failure anywhere leaves nothing behind.
  const sql = read(name).split('\n')
    .filter(line => !/^(BEGIN|COMMIT);$/.test(line) && !/^SET LOCAL (lock|statement)_timeout=/.test(line)).join('\n');
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m.test(sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, ''))) throw new Error('OPEN_TRANSACTION ' + name);
  return `\n-- ${name.replace(/_preview|_staging/g, '')}\n` + sql.replace(/^(\s*--[^\n]*\n)+/, '');
}

export function buildLiveSql() {
  let ledger = LEDGER_FILES.map(part).join('');
  ledger = replaceOnce(ledger, "CHECK (mode IN ('STAGING_ONLY','PREVIEW_VALIDATED'))", "CHECK (mode IN ('OFF','STAGING_ONLY'))");
  ledger = replaceOnce(ledger, "mode text NOT NULL DEFAULT 'STAGING_ONLY'", "mode text NOT NULL DEFAULT 'OFF'");
  ledger = replaceOnce(ledger, `,
  CONSTRAINT policy_no_live_activation
    CHECK (production_activated_at IS NULL)`, '');
  const body = toLive(ledger + CUTOVER_FILES.map(part).join(''));
  if (/'testnet(-staging)?'/.test(body.replace(/enabled_v2\('testnet'\)/g, ''))) throw new Error('TEST_NETWORK_LEFT');
  return `-- GENERATED by scripts/build-five-level-live-sql.mjs. Do not edit.
-- Installs the five-level ledger switched OFF. Requires a backup and explicit approval.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $fresh$ BEGIN
 IF to_regnamespace('veinvite_five_level') IS NOT NULL OR to_regnamespace('veinvite_multilevel_staging') IS NOT NULL
  OR EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'multilevel%')
 THEN RAISE EXCEPTION 'FIVE_LEVEL_ALREADY_INSTALLED'; END IF;
END $fresh$;
${body}
${LIVE_FILES.map(part).join('')}
-- The parts above check each other while switched on. Leave the ledger off.
UPDATE veinvite_five_level.policy_control SET mode='OFF';
DO $final$ BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN (VALUES('anon'),('authenticated')) r(name)
   WHERE (p.pronamespace='veinvite_five_level'::regnamespace
     OR (p.pronamespace='public'::regnamespace AND p.proname LIKE 'multilevel%'))
    AND has_function_privilege(r.name,p.oid,'EXECUTE'))
  OR EXISTS(SELECT FROM pg_class c WHERE c.relnamespace='veinvite_five_level'::regnamespace AND c.relkind='r'
    AND (NOT c.relrowsecurity OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE')))
 THEN RAISE EXCEPTION 'FIVE_LEVEL_OPEN_PRIVILEGE'; END IF;
 IF veinvite_five_level.enabled_v2('mainnet') THEN RAISE EXCEPTION 'FIVE_LEVEL_NOT_OFF'; END IF;
END $final$;
COMMIT;
`;
}

/** Reviewed changes to the installed ledger, applied together or not at all. */
export function buildLiveChange(names) {
  for (const name of names) if (!LEDGER_FILES.includes(name) && !LIVE_FILES.slice(1).includes(name)) throw new Error('UNKNOWN_LEDGER_FILE');
  const body = toLive(names.map(part).join(''));
  // A live-only migration must still reject an enabled test network. Preserve this negative guard in the SQL.
  const networkCheck = body.replace(/OR veinvite_five_level\.enabled_v2\('testnet'\)/g, '');
  if (/veinvite_multilevel_staging|'testnet(-staging)?'/.test(networkCheck)) throw new Error('TEST_NETWORK_LEFT');
  return `-- GENERATED by scripts/build-five-level-live-sql.mjs. Requires a backup and explicit approval.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
${body}
COMMIT;
`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const names = process.argv.slice(2);
  process.stdout.write(names.length ? buildLiveChange(names) : buildLiveSql());
}

