import 'server-only';

import { ThorClient } from '@vechain/sdk-network';

import { supabaseAdmin } from '@/lib/supabaseServer';
import {
  FAMILY_DEPTH, MIN_B3TR_WEI, gatheringSinks, supportFindings, watchEnd,
  WATCH_BLOCKS, type Outgoing, type Support,
} from '@/lib/sybil/v2/familyMoneyRules';
import { loadAutomaticRules } from '@/lib/sybil/v2/automaticRules';
import { loadAnalyticsExcludedWallets } from '@/lib/sybil/v2/analyticsExcludedWallets';
import {
  didMissionsTogether, isBusyWallet, manyFriendsPaid, movedTogether, paidInARow, sentAfterVote, sentToInviter, sharedBrowsers, type Fact,
} from '@/lib/sybil/v2/coordination';
import type { SybilV2Signal } from '@/lib/sybil/v2/policy';
import { TRANSFER_EVENT, matchReturnTransfers } from '@/lib/sybil/v2/returnWindow';
import { SYBIL_V2_ANALYZER_VERSION } from '@/lib/sybil/v2/version';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';

/** The weight each finding has in the review decision. */
const WEIGHT: Record<string, Pick<SybilV2Signal, 'family' | 'strength' | 'score'>> = {
  FAMILY_B3TR_RETURN: { family: 'POST_PAYOUT', strength: 'HIGH', score: 60 },
  SHARED_B3TR_GATHERING: { family: 'POST_PAYOUT', strength: 'HIGH', score: 60 },
  FAMILY_MISSION_SUPPORT: { family: 'FUNDING', strength: 'HIGH', score: 60 },
  MEMBER_MISSION_SUPPORT: { family: 'FUNDING', strength: 'MEDIUM', score: 30 },
  INVITER_B3TR_SUPPORT: { family: 'FUNDING', strength: 'MEDIUM', score: 28 },
  INVITER_B3TR_REPEATED: { family: 'FUNDING', strength: 'HIGH', score: 60 },
  FRIENDS_PAID_IN_A_ROW: { family: 'FUNDING', strength: 'HIGH', score: 60 },
  INVITER_PAID_AFTER_VOTE: { family: 'FUNDING', strength: 'HIGH', score: 60 },
  MOVED_TOGETHER: { family: 'SECURITY_IDENTITY', strength: 'HIGH', score: 60 },
  MISSIONS_TOGETHER: { family: 'SECURITY_IDENTITY', strength: 'HIGH', score: 60 },
  INVITEE_COIN_RETURN: { family: 'POST_PAYOUT', strength: 'HIGH', score: 60 },
  SHARED_BROWSER: { family: 'SECURITY_IDENTITY', strength: 'HIGH', score: 60 },
  SHARED_BROWSER_QUICK: { family: 'SECURITY_IDENTITY', strength: 'MEDIUM', score: 30 },
};
// Database rules may take any stored HIGH fact, or any FUNDING fact, as support for an
// automatic restriction. These rows stay outside both, so they only ever ask for a review.
const STORED = { evidence_family: 'POST_PAYOUT', strength: 'MEDIUM', score: 30 } as const;
const OUTGOING = 'MISSION_B3TR_OUT';
// The only rows the announced database rules read. Everything else asks a person.
const RULE_HIT = 'AUTO_RULE_HIT';
const DAILY_READ = 'FAMILY_DAILY_READ';
const DAY = 24 * 60 * 60 * 1000;
const PAGE = 200;
const MAX_PAGES = 5;
const MAX_SENDERS = 20;
const plainAccounts = new Map<string, boolean>();

type Invite = {
  invite_code: string; activation_network: string | null; inviter_wallet: string;
  invitee_wallet: string | null; activation_block: number | string | null;
  vote_completed: boolean; vote_completed_block: number | string | null;
};
type Logs = Parameters<typeof matchReturnTransfers>[4];

const topic = (wallet: string) => '0x' + wallet.slice(2).padStart(64, '0');

/** The wallet, its inviter, the inviter of that one, up to five steps. */
async function line(wallet: string, network: string): Promise<string[]> {
  const wallets = [wallet];
  while (wallets.length <= FAMILY_DEPTH) {
    const { data, error } = await supabaseAdmin.from('invitations').select('inviter_wallet')
      .eq('activation_network', network).eq('invitee_wallet', wallets[wallets.length - 1]).limit(1);
    if (error) throw error;
    const parent = data?.[0]?.inviter_wallet?.toLowerCase();
    if (!parent || wallets.includes(parent)) break;
    wallets.push(parent);
  }
  return wallets;
}

async function isPlainAccount(wallet: string, node: string): Promise<boolean> {
  const known = plainAccounts.get(wallet);
  if (known !== undefined) return known;
  const response = await fetch(node.replace(/\/$/, '') + '/accounts/' + wallet, {
    cache: 'no-store', signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Error('Account lookup HTTP ' + response.status);
  const account = await response.json() as { hasCode?: boolean };
  if (typeof account.hasCode !== 'boolean') throw new Error('Unknown account type');
  if (plainAccounts.size > 5000) plainAccounts.clear();
  plainAccounts.set(wallet, !account.hasCode);
  return !account.hasCode;
}

async function readOutgoing(
  wallet: string, uplines: string[], from: number, newFrom: number, to: number, excluded: Set<string>,
): Promise<Outgoing[]> {
  const config = getVeBetterNetworkConfig();
  const b3tr = config.b3trAddress.toLowerCase();
  const thor = ThorClient.at(config.nodeUrl);
  const read = async (start: number, recipients: string[] | null) => {
    const rows: Logs = [];
    if (start > to) return rows;
    const base = { address: b3tr, topic0: TRANSFER_EVENT, topic1: topic(wallet) };
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const logs = await thor.logs.filterRawEventLogs({
        range: { unit: 'block', from: start, to }, options: { offset: page * PAGE, limit: PAGE }, order: 'asc',
        criteriaSet: recipients ? recipients.map(to => ({ ...base, topic2: topic(to) })) : [base],
      });
      rows.push(...logs as Logs);
      if (logs.length < PAGE) break;
    }
    return rows;
  };
  // Transfers up the referral line are always read in full. Others continue where the last read ended.
  const [direct, other] = await Promise.all([uplines.length ? read(from, uplines) : [], read(newFrom, null)]);
  const seen = new Map<string, Outgoing>();
  for (const { token } of matchReturnTransfers(wallet, b3tr, from, to, [...direct, ...other], [], excluded)) {
    if (BigInt(token.amountWei) >= MIN_B3TR_WEI) seen.set(token.tx + token.sink, token);
  }
  return [...seen.values()];
}

async function missionSources(code: string): Promise<Support[]> {
  const { data, error } = await supabaseAdmin.from('sybil_v2_evidence_records').select('evidence')
    .eq('invite_code', code).in('signal_code', ['V218_FUNDING_COMPLETE', 'POST_VOTE_FUNDING_OBSERVATION_COMPLETE'])
    .order('observed_block', { ascending: false, nullsFirst: false }).limit(1);
  if (error) throw error;
  const sources = (data?.[0]?.evidence as { sources?: Support[] } | undefined)?.sources;
  return Array.isArray(sources) ? sources.map(row => ({ ...row, sender: String(row.sender).toLowerCase() })) : [];
}

/** An approved wallet has no system recheck, so its transfers are read once a day until the watch ends. */
export async function approvedWatchDue(
  invitation: Pick<Invite, 'invite_code' | 'activation_network'> & { vote_completed_at: string | null }, now: number,
): Promise<boolean> {
  const voted = Date.parse(invitation.vote_completed_at ?? '');
  if (invitation.activation_network !== 'mainnet' || !(now - voted <= 31 * DAY)) return false;
  const { data, error } = await supabaseAdmin.from('sybil_v2_evidence_records').select('invite_code')
    .eq('invite_code', invitation.invite_code).eq('signal_code', DAILY_READ)
    .gt('created_at', new Date(now - DAY).toISOString()).limit(1);
  if (error) throw error;
  return !data?.length;
}

/** Remember the daily read of an approved wallet. */
export async function recordApprovedWatch(invitation: Invite, now: number): Promise<void> {
  const { error } = await supabaseAdmin.from('sybil_v2_evidence_records').upsert({
    invite_code: invitation.invite_code, network: invitation.activation_network,
    subject_wallet: invitation.invitee_wallet?.toLowerCase(), analyzer_version: SYBIL_V2_ANALYZER_VERSION,
    ...STORED, signal_code: DAILY_READ, strength: 'INFO', score: 0, evidence: {},
    dedupe_key: ['family', invitation.invite_code, 'read', Math.floor(now / 3_600_000)].join(':'),
  }, { onConflict: 'dedupe_key', ignoreDuplicates: true });
  if (error) throw error;
}

type Common = { invite_code: string; network: string; subject_wallet: string; analyzer_version: string };

function factRows(common: Common, vote: number | null, facts: Fact[]): Array<Record<string, unknown>> {
  return facts.flatMap(({ info, automatic, key, ...fact }) => {
    const row = { ...common, ...STORED, observed_block: vote, ...fact, ...(info ? { strength: 'INFO', score: 0 } : {}),
      dedupe_key: ['family', common.invite_code, fact.signal_code, key].join(':') };
    return automatic ? [row, { ...row, signal_code: RULE_HIT, strength: 'INFO', score: 0,
      evidence: { ...fact.evidence, rule: fact.signal_code },
      dedupe_key: ['family', common.invite_code, 'rule', fact.signal_code, key].join(':') }] : [row];
  });
}

async function save(records: Array<Record<string, unknown>>): Promise<void> {
  if (!records.length) return;
  const { error } = await supabaseAdmin.from('sybil_v2_evidence_records')
    .upsert(records, { onConflict: 'dedupe_key', ignoreDuplicates: true });
  if (error) throw error;
}

const TURN = 10 * 60 * 1000;
const TURNS = 144;
const WEEK_BLOCKS = 60_480;

/**
 * The full watch ends 30 days after the vote, coins between the two can still come later. Each older friend gets a
 * turn of ten minutes a day. One turn looks a week back, so missed turns lose nothing.
 */
export async function watchOlderFriends(now: number): Promise<number> {
  const rules = await loadAutomaticRules(supabaseAdmin);
  if (rules === null) return 0;
  const { nodeUrl, b3trAddress } = getVeBetterNetworkConfig();
  const thor = ThorClient.at(nodeUrl);
  const to = (await thor.blocks.getBlockCompressed('finalized'))?.number;
  if (!to) throw new Error('Final block unavailable');
  const turn = Math.floor(now / TURN) % TURNS;
  let checked = 0;
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabaseAdmin.from('invitations')
      .select('invite_code,inviter_wallet,invitee_wallet,activation_block,vote_completed_block').eq('activation_network', 'mainnet')
      .eq('reward_status', 'PAID').lt('vote_completed_block', to - WATCH_BLOCKS + WEEK_BLOCKS)
      .order('invite_code', { ascending: true }).range(offset, offset + 999);
    if (error) throw error;
    for (const row of data ?? []) {
      const code = String(row.invite_code);
      if (!row.invitee_wallet || [...code].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 100_003, 7) % TURNS !== turn) continue;
      const wallet = row.invitee_wallet.toLowerCase();
      const inviter = row.inviter_wallet.toLowerCase();
      const vote = Number(row.vote_completed_block);
      if ((await loadAnalyticsExcludedWallets([wallet, inviter])).size) continue;
      const from = Math.max(vote + 1, to - WEEK_BLOCKS);
      const common = { invite_code: code, network: 'mainnet', subject_wallet: wallet, analyzer_version: SYBIL_V2_ANALYZER_VERSION };
      const uplines = (await line(wallet, 'mainnet')).slice(2);
      const [back, after, side, up] = await Promise.all([
        sentToInviter(wallet, inviter, from, to, rules, thor), sentAfterVote(wallet, inviter, vote, from, to, rules, thor),
        movedTogether(wallet, inviter, from, 'mainnet', to, rules, new Set(), thor),
        uplines.length ? thor.logs.filterRawEventLogs({ range: { unit: 'block', from, to }, options: { offset: 0, limit: 1000 },
          order: 'asc', criteriaSet: uplines.map(sink => ({ address: b3trAddress, topic0: TRANSFER_EVENT,
            topic1: topic(wallet), topic2: topic(sink) })) }) : [],
      ]);
      const higher = matchReturnTransfers(wallet, b3trAddress.toLowerCase(), from, to, up as Logs, [], new Set())
        .filter(({ token }) => token.second * 1000 >= rules.since).map(({ token }): Fact => ({
          signal_code: 'FAMILY_B3TR_RETURN', related_wallet: token.sink, observed_block: token.block,
          observed_at: new Date(token.second * 1000).toISOString(),
          evidence: { tx: token.tx, amountWei: token.amountWei, level: uplines.indexOf(token.sink) + 2, beforeVote: false },
          key: token.tx + ':' + token.sink }));
      await save(factRows(common, vote, [...back, ...after, ...side, ...higher]));
      checked += 1;
    }
    if ((data ?? []).length < 1000) return checked;
  }
}

/**
 * Money between a friend and the people around the invitation. Findings pause the reward for a
 * person to look at. Findings of the announced rules are also written down for the database to decide.
 */
export async function loadFamilySignals(
  invitation: Invite, finalized: number | null, excluded: Set<string>,
): Promise<{ ready: boolean; signals: SybilV2Signal[] }> {
  const network = invitation.activation_network;
  const wallet = invitation.invitee_wallet?.toLowerCase();
  const start = Number(invitation.activation_block);
  if (network !== 'mainnet' || !wallet || !Number.isSafeInteger(start) || start <= 0) return { ready: true, signals: [] };
  if (finalized === null) return { ready: false, signals: [] };
  const db = supabaseAdmin;
  const code = invitation.invite_code;
  const vote = invitation.vote_completed ? Number(invitation.vote_completed_block) : null;
  const end = watchEnd(vote, finalized);

  const [family, sources, last, cleared, rules] = await Promise.all([
    line(wallet, network), vote === null ? [] : missionSources(code),
    db.from('sybil_v2_evidence_records').select('observed_block').eq('invite_code', code)
      .eq('signal_code', OUTGOING).order('observed_block', { ascending: false }).limit(1),
    db.from('sybil_v2_assessment_events').select('created_at').eq('invite_code', code)
      .eq('source', 'OPERATOR').eq('state', 'CLEAR').order('created_at', { ascending: false }).limit(1),
    loadAutomaticRules(db),
  ]);
  if (last.error) throw last.error;
  if (cleared.error) throw cleared.error;

  const common = { invite_code: code, network, subject_wallet: wallet, analyzer_version: SYBIL_V2_ANALYZER_VERSION };
  const rows: Array<Record<string, unknown>> = [];
  const uplines = family.slice(1);
  const inviter = invitation.inviter_wallet.toLowerCase();
  const thor = ThorClient.at(getVeBetterNetworkConfig().nodeUrl);
  const toRows = (facts: Fact[]) => factRows(common, vote, facts);
  const add = (facts: Fact[]) => rows.push(...toRows(facts));

  const senders = [...new Set(sources.map(row => row.sender))]
    .filter(sender => /^0x[0-9a-f]{40}$/u.test(sender) && !excluded.has(sender)).slice(0, MAX_SENDERS);
  if (senders.length) {
    const [invited, inviting] = await Promise.all([
      db.from('invitations').select('invitee_wallet').eq('activation_network', network).in('invitee_wallet', senders),
      db.from('invitations').select('inviter_wallet').eq('activation_network', network).in('inviter_wallet', senders),
    ]);
    if (invited.error) throw invited.error;
    if (inviting.error) throw inviting.error;
    const members = new Set([...(invited.data ?? []).map(row => String(row.invitee_wallet).toLowerCase()),
      ...(inviting.data ?? []).map(row => String(row.inviter_wallet).toLowerCase())]);
    const lines = new Map<string, string[]>();
    for (const member of members) lines.set(member, await line(member, network));
    for (const found of supportFindings(family, sources.filter(row => senders.includes(row.sender)), lines)) {
      rows.push({ ...common, ...STORED, signal_code: found.code, related_wallet: found.sender, observed_block: vote,
        evidence: { assets: sources.filter(row => row.sender === found.sender)
          .map(row => ({ asset: row.asset, amountWei: row.totalAmountWei, tx: row.lastTxId ?? null })) },
        dedupe_key: ['family', code, found.code, found.sender].join(':') });
    }
  }
  if (rules !== null) {
    if (!excluded.has(inviter)) {
      for (const facts of await Promise.all([
        manyFriendsPaid(code, inviter, network, finalized, rules, thor), sentToInviter(wallet, inviter, start, end, rules, thor),
        vote === null ? [] : sentAfterVote(wallet, inviter, vote, start, end, rules, thor),
      ])) add(facts);
    }
    if (vote !== null) add(await paidInARow(code, wallet, uplines, start, vote, network, finalized, rules, excluded, thor));
    add(await sharedBrowsers(wallet, network, rules));
    for (const facts of await Promise.all([movedTogether(wallet, inviter, start, network, finalized, rules, excluded, thor),
      didMissionsTogether(wallet, inviter, start, vote, network, finalized, rules, excluded, thor)])) add(facts);
  }

  const lastBlock = Number(last.data?.[0]?.observed_block ?? 0);
  const { nodeUrl } = getVeBetterNetworkConfig();
  const sent = end < start ? [] : await readOutgoing(wallet, uplines, start, Math.max(start, lastBlock + 1), end, excluded);
  for (const transfer of sent) {
    const upline = uplines.indexOf(transfer.sink);
    if (upline < 0 && !await isPlainAccount(transfer.sink, nodeUrl)) continue;
    const proof = { ...common, ...STORED, related_wallet: transfer.sink,
      observed_block: transfer.block, observed_at: new Date(transfer.second * 1000).toISOString(),
      evidence: { tx: transfer.tx, amountWei: transfer.amountWei, level: upline < 0 ? null : upline + 1,
        beforeVote: vote === null || transfer.block <= vote } };
    rows.push({ ...proof, signal_code: OUTGOING, strength: 'INFO', score: 0,
      dedupe_key: ['family', code, 'out', transfer.tx, transfer.sink].join(':') });
    if (upline >= 0) rows.push({ ...proof, signal_code: 'FAMILY_B3TR_RETURN',
      dedupe_key: ['family', code, 'return', transfer.tx, transfer.sink].join(':') });
  }
  await save(rows);

  const own = await db.from('sybil_v2_evidence_records').select('related_wallet')
    .eq('invite_code', code).eq('signal_code', OUTGOING).limit(1000);
  if (own.error) throw own.error;
  const sinks = [...new Set((own.data ?? []).map(row => String(row.related_wallet)))].slice(0, 50);
  if (sinks.length) {
    const peers = await db.from('sybil_v2_evidence_records').select('subject_wallet,related_wallet,observed_at,observed_block')
      .eq('network', network).eq('signal_code', OUTGOING).in('related_wallet', sinks)
      .order('observed_at', { ascending: false }).limit(1000);
    if (peers.error) throw peers.error;
    const known = (peers.data ?? []).map(row => ({ wallet: String(row.subject_wallet), sink: String(row.related_wallet),
      second: Date.parse(String(row.observed_at)) / 1000, block: Number(row.observed_block) }));
    const recent = known.filter(row => rules !== null && row.second * 1000 >= rules.since);
    const together = new Set(rules === null ? [] : gatheringSinks(wallet, recent, rules.limits.gatherWallets, rules.limits.gatherSeconds));
    const gathered: Fact[] = [];
    for (const sink of new Set([...together, ...gatheringSinks(wallet, known)])) {
      const latest = known.filter(row => row.sink === sink && row.wallet === wallet).sort((a, b) => a.block - b.block).at(-1)!;
      if (await isBusyWallet(sink, latest.block, finalized, thor)) continue;
      gathered.push({ signal_code: 'SHARED_B3TR_GATHERING', related_wallet: sink, evidence: {}, key: sink,
        observed_block: latest.block, observed_at: new Date(latest.second * 1000).toISOString(), automatic: together.has(sink) });
    }
    await save(toRows(gathered));
  }

  // Facts already accepted by the operator stay accepted. Only later ones count again.
  let query = db.from('sybil_v2_evidence_records').select('signal_code,related_wallet')
    .eq('invite_code', code).in('signal_code', Object.keys(WEIGHT));
  const clearedAt = cleared.data?.[0]?.created_at;
  if (clearedAt) query = query.gt('created_at', clearedAt);
  const facts = await query.limit(200);
  if (facts.error) throw facts.error;
  const signals = new Map<string, SybilV2Signal>();
  for (const row of facts.data ?? []) {
    signals.set(row.signal_code + row.related_wallet, {
      code: row.signal_code, ...WEIGHT[row.signal_code], independentKey: row.related_wallet ?? undefined });
  }
  return { ready: true, signals: [...signals.values()] };
}
