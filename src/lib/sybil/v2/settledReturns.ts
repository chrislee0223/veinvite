import 'server-only';
import { ThorClient } from '@vechain/sdk-network';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';
import { loadKnownProtocolDestinations } from '@/lib/sybil/v2/protocolDestinations';
import { GAS_TOKEN, TRANSFER_EVENT, matchReturnTransfers } from '@/lib/sybil/v2/returnWindow';
import { SYBIL_V2_ANALYZER_VERSION } from '@/lib/sybil/v2/version';

type Due = { invite_code: string; wallet: string; vote_block: number | string;
  paid_block: number | string; last_block: number | string | null };

async function chainRead(node: string, path: string) {
  const response = await fetch(node.replace(/\/$/, '') + path, {
    cache: 'no-store', signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error('Return verification HTTP ' + response.status);
  return await response.json() as { hasCode?: boolean; origin?: string; id?: string } | null;
}

async function scan(row: Due, finalized: number, thor: ThorClient, excluded: Set<string>) {
  const config = getVeBetterNetworkConfig();
  const { wallet, invite_code: code } = row;
  const start = Number(row.vote_block) + 1;
  const paid = Number(row.paid_block);
  // Read an extra 30 blocks for a gas transfer spanning the cursor boundary.
  // Only advance the cursor through the fully covered portion.
  const from = Math.max(start, Number(row.last_block ?? 0) + 1);
  const end = Math.min(paid + 259200, finalized - 30, from + 60479);
  if (!/^0x[0-9a-f]{40}$/.test(wallet) || ![start,paid,from,end].every(Number.isSafeInteger) ||
      start <= 0 || paid < start - 1) throw new Error('Invalid return scan boundary');
  if (end < from) return;
  const to = end + 30;
  async function logs(address: string) {
    const rows: Parameters<typeof matchReturnTransfers>[4] = [];
    for (let offset = 0; offset < 1000; offset += 200) {
      const page = await thor.logs.filterRawEventLogs({
        range: { unit: 'block', from, to },
        options: { offset, limit: 200 }, order: 'asc',
        criteriaSet: [{ address, topic0: TRANSFER_EVENT, topic1: '0x' + wallet.slice(2).padStart(64,'0') }],
      });
      rows.push(...page as Parameters<typeof matchReturnTransfers>[4]);
      if (page.length < 200) return rows;
    }
    throw new Error('Incomplete return scan');
  }
  const [tokens, gas] = await Promise.all([logs(config.b3trAddress), logs(GAS_TOKEN)]);
  const matches = matchReturnTransfers(wallet, config.b3trAddress.toLowerCase(),
    from, to, tokens, gas, excluded);
  const common = { invite_code: code, network: 'mainnet', subject_wallet: wallet,
    evidence_family: 'POST_PAYOUT', strength: 'INFO', score: 0,
    analyzer_version: SYBIL_V2_ANALYZER_VERSION };
  const known = new Map<string, boolean>();
  const rows = [];
  async function signed(tx: string) {
    const proof = await chainRead(config.nodeUrl, '/transactions/' + tx);
    if (proof?.id?.toLowerCase() !== tx || !proof.origin) throw new Error('Missing transfer origin');
    return proof.origin.toLowerCase() === wallet;
  }
  for (const { token, gas: fee } of matches) {
    if (token.block > end) continue;
    if (!known.has(token.sink)) {
      const account = await chainRead(config.nodeUrl, '/accounts/' + token.sink + '?revision=' + finalized);
      if (typeof account?.hasCode !== 'boolean') throw new Error('Unknown destination type');
      known.set(token.sink, account.hasCode);
    }
    if (known.get(token.sink)) continue;
    const direct = !!fee && await signed(token.tx) && await signed(fee.tx);
    rows.push({ ...common, signal_code: 'V218_B3TR_RETURN', related_wallet: token.sink,
      observed_at: new Date(token.second * 1000).toISOString(), observed_block: token.block,
      evidence: { tx: token.tx, amountWei: token.amountWei, gasTx: fee?.tx ?? null,
        gasDelay: fee ? fee.second-token.second : null, gasWei: fee?.amountWei ?? null,
        plainAccount: true, direct },
      dedupe_key: ['v218',code,token.tx,token.sink].join(':') });
  }
  // One atomic write. A partial scan can never advance the cursor.
  const result = await supabaseAdmin.from('sybil_v2_evidence_records').upsert([...rows,
    { ...common, signal_code: 'V218_RETURN_SCAN_COMPLETE', related_wallet: null,
      observed_at: null, observed_block: end, evidence: { from, through: end, finalized },
      dedupe_key: ['v218',code,'through',end].join(':') },
  ], { onConflict: 'dedupe_key', ignoreDuplicates: true });
  if (result.error) throw result.error;
}

export async function runSettledReturns() {
  const config = getVeBetterNetworkConfig();
  if (process.env.VERCEL_ENV !== 'production' || config.network !== 'mainnet') return;
  const db = supabaseAdmin;
  const due = await db.from('sybil_v218_return_due').select('*')
    .order('last_check', { nullsFirst: true }).order('invite_code').limit(12);
  if (due.error) throw due.error;
  const failures: string[] = [];
  if (due.data?.length) {
    const excluded = await loadKnownProtocolDestinations(config.network);
    const thor = ThorClient.at(config.nodeUrl);
    const finalized = Number((await thor.blocks.getBlockCompressed('finalized'))?.number);
    if (!Number.isSafeInteger(finalized) || finalized <= 0) throw new Error('Missing finality');
    for (const row of due.data as Due[]) {
      try { await scan(row, finalized, thor, excluded); }
      catch (err) {
        failures.push(row.invite_code);
        console.error('Sybil return scan pending', row.invite_code,
          err instanceof Error ? err.message : 'incomplete chain evidence');
      }
    }
  }
  // Retry outstanding decisions even when no new scans are due. SQL rechecks
  // authority and the entire cohort under the historical referral lock.
  const hits = await db.from('operator_sybil_v218_review').select('invite_code')
    .eq('reason','PAIRED_RETURN').order('invite_code').limit(50);
  if (hits.error) throw hits.error;
  for (const hit of hits.data ?? []) {
    const result = await db.rpc('apply_sybil_v218_return', { p_code: hit.invite_code });
    if (result.error) failures.push(hit.invite_code);
  }
  if (failures.length) throw new Error('Incomplete Sybil return checks: ' + failures.length);
}
