import 'server-only';

import type { ThorClient } from '@vechain/sdk-network';

import { supabaseAdmin } from '@/lib/supabaseServer';
import { loadAnalyticsExcludedWallets } from '@/lib/sybil/v2/analyticsExcludedWallets';
import {
  BUSY_SENDERS, DAY_BLOCKS, MIN_B3TR_WEI, MIN_SUPPORT_WEI, WATCH_BLOCKS, changedQuickly, fundedTogether, missionsTogether, sideBySide,
  type AppUse, type Funded, type Rules, type Seen,
} from '@/lib/sybil/v2/familyMoneyRules';
import { GAS_TOKEN, TRANSFER_EVENT, matchReturnTransfers } from '@/lib/sybil/v2/returnWindow';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';

/** What was found around one friend. The caller adds the invitation and stores it. */
export type Fact = {
  signal_code: string; related_wallet: string; evidence: Record<string, unknown>; key: string;
  observed_block?: number; observed_at?: string; info?: boolean;
  /** The announced rules decide this alone. Without it a person looks first. */
  automatic?: boolean;
};
type Logs = Parameters<typeof matchReturnTransfers>[4];

const PAGE = 1000;
const MAX_PAGES = 3;
// The node refuses more in one question.
const MAX_CRITERIA = 10;
const MAX_FRIENDS = 100;
const topic = (wallet: string) => '0x' + wallet.slice(2).padStart(64, '0');
const at = (seconds: number) => new Date(seconds * 1000).toISOString();
const lower = (value: unknown) => String(value).toLowerCase();

async function pages<T>(read: (offset: number) => Promise<T[]>, most = MAX_PAGES): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < most; page += 1) {
    const next = await read(page * PAGE);
    rows.push(...next);
    if (next.length < PAGE) break;
  }
  return rows;
}

type Criteria = Parameters<ThorClient['logs']['filterRawEventLogs']>[0]['criteriaSet'];

async function events(thor: ThorClient, from: number, to: number, criteriaSet: Criteria, most?: number): Promise<Logs> {
  if (to < from) return [];
  return await pages(async offset => await thor.logs.filterRawEventLogs({
    range: { unit: 'block', from, to }, options: { offset, limit: PAGE }, order: 'asc', criteriaSet }) as Logs, most);
}

/** Friends a person already approved do not count against the others. */
async function withoutApproved(codes: string[]): Promise<string[]> {
  if (!codes.length) return [];
  const { data, error } = await supabaseAdmin.from('sybil_v2_assessment_events').select('invite_code')
    .in('invite_code', codes).eq('source', 'OPERATOR').eq('state', 'CLEAR').limit(1000);
  if (error) throw error;
  const approved = new Set((data ?? []).map(row => String(row.invite_code)));
  return codes.filter(code => !approved.has(code));
}

/** The inviter gave B3TR to several friends, at any pace. */
export async function manyFriendsPaid(
  code: string, inviter: string, network: string, finalized: number, { since, limits }: Rules, thor: ThorClient,
): Promise<Fact[]> {
  const { data, error } = await supabaseAdmin.from('invitations')
    .select('invite_code,invitee_wallet,activation_block,vote_completed_block')
    .eq('activation_network', network).eq('inviter_wallet', inviter).gt('activation_block', 0)
    .order('activation_block', { ascending: false }).limit(MAX_FRIENDS);
  if (error) throw error;
  const friends = (data ?? []).filter(row => row.invitee_wallet);
  if (friends.length < limits.friends || !friends.some(row => row.invite_code === code)) return [];
  const b3tr = getVeBetterNetworkConfig().b3trAddress.toLowerCase();
  const from = Math.min(...friends.map(row => Number(row.activation_block)));
  if (from > finalized) return [];
  const criteria = friends.map(row => ({ address: b3tr, topic0: TRANSFER_EVENT, topic1: topic(inviter),
    topic2: topic(lower(row.invitee_wallet)) }));
  const logs: Logs = [];
  for (let index = 0; index < criteria.length; index += MAX_CRITERIA) {
    logs.push(...await events(thor, from, finalized, criteria.slice(index, index + MAX_CRITERIA)));
  }
  const sent = matchReturnTransfers(inviter, b3tr, from, finalized, logs, [], new Set())
    .map(({ token }) => token).filter(token => token.second * 1000 >= since);
  const paid = friends.filter(row => {
    const start = Number(row.activation_block);
    const end = row.vote_completed_block === null ? finalized : Number(row.vote_completed_block) + WATCH_BLOCKS;
    return sent.filter(token => token.sink === lower(row.invitee_wallet) && token.block >= start && token.block <= end)
      .reduce((sum, token) => sum + BigInt(token.amountWei), 0n) >= MIN_SUPPORT_WEI.B3TR;
  }).map(row => String(row.invite_code));
  if (!paid.includes(code)) return [];
  const others = await withoutApproved(paid.filter(other => other !== code));
  return others.length + 1 < limits.friends ? [] : [{ signal_code: 'INVITER_B3TR_REPEATED', related_wallet: inviter,
    observed_at: at(Math.max(...sent.map(token => token.second))), automatic: true,
    evidence: { otherInvites: others.slice(0, 20) }, key: inviter }];
}

type Payment = { from: string; to: string; block: number; second: number };

/** Mission money worth looking at, in either coin. */
function payments(logs: Logs, since: number): Payment[] {
  const b3tr = getVeBetterNetworkConfig().b3trAddress.toLowerCase();
  return logs.flatMap(log => {
    const [, from, to] = (log.topics ?? []).map(value => '0x' + value.toLowerCase().slice(-40));
    const minimum = lower(log.address) === b3tr ? MIN_SUPPORT_WEI.B3TR : MIN_SUPPORT_WEI.VTHO;
    const block = Number(log.meta?.blockNumber);
    const second = Number(log.meta?.blockTimestamp);
    return from && to && Number.isSafeInteger(block) && second * 1000 >= since && BigInt(log.data ?? '0x0') >= minimum
      ? [{ from, to, block, second }] : [];
  });
}

/**
 * One member paid several friends within a day, from the day before they joined, and they voted together.
 * Money from outside the invite line counts by itself only right around the moment of joining, which a
 * stranger cannot see. Otherwise anyone could accuse people by sending them coins.
 */
export async function paidInARow(
  code: string, wallet: string, uplines: string[], start: number, vote: number, network: string, finalized: number,
  { since, limits }: Rules, excluded: Set<string>, thor: ThorClient,
): Promise<Fact[]> {
  const db = supabaseAdmin;
  const coins = [getVeBetterNetworkConfig().b3trAddress.toLowerCase(), GAS_TOKEN];
  const received = payments(await events(thor, Math.max(1, start - DAY_BLOCKS), Math.min(vote, finalized),
    coins.map(address => ({ address, topic0: TRANSFER_EVENT, topic2: topic(wallet) }))), since)
    .filter(row => row.from !== wallet && !excluded.has(row.from));
  const senders = [...new Set(received.map(row => row.from))].slice(0, 100);
  if (!senders.length) return [];
  const [inviting, invited] = await Promise.all((['inviter_wallet', 'invitee_wallet'] as const).map(async column => {
    const { data, error } = await db.from('invitations').select('inviter_wallet,invitee_wallet')
      .eq('activation_network', network).gt('activation_block', 0).in(column, senders).limit(1000);
    if (error) throw error;
    return (data ?? []).map(row => lower(row[column]));
  }));
  // Friends who voted within an hour of this one, whoever invited them.
  const near = await db.from('invitations').select('invite_code,invitee_wallet,vote_completed_block')
    .eq('activation_network', network).gte('vote_completed_block', vote - limits.voteBlocks)
    .lte('vote_completed_block', vote + limits.voteBlocks).limit(1000);
  if (near.error) throw near.error;
  const allowed = new Set(await withoutApproved((near.data ?? []).map(row => String(row.invite_code)).filter(other => other !== code)));
  const peers = new Map((near.data ?? []).filter(row => row.invite_code === code || allowed.has(row.invite_code))
    .map(row => [lower(row.invitee_wallet), row]));
  if (peers.size < limits.friends) return [];
  const facts: Fact[] = [];
  for (const sender of new Set([...inviting, ...invited])) {
    const mine = received.filter(row => row.from === sender);
    const own = mine.map(row => row.block);
    const sent = payments(await events(thor, Math.max(1, Math.min(...own) - limits.paidBlocks),
      Math.min(finalized, Math.max(...own) + limits.paidBlocks),
      coins.map(address => ({ address, topic0: TRANSFER_EVENT, topic1: topic(sender) }))), since);
    const rows = [...peers].map(([friend, row]): Funded => ({ code: String(row.invite_code),
      vote: Number(row.vote_completed_block), blocks: sent.filter(item => item.to === friend).map(item => item.block) }))
      .filter(row => row.blocks.length);
    const together = fundedTogether(code, rows, limits);
    if (together.length) facts.push({ signal_code: 'FRIENDS_PAID_IN_A_ROW', related_wallet: sender,
      observed_at: at(Math.max(...mine.map(row => row.second))),
      automatic: (uplines.includes(sender) || own.some(block => Math.abs(block - start) <= limits.joinBlocks)),
      evidence: { otherInvites: together.slice(0, 20) }, key: sender });
  }
  return facts;
}

/** Someone else who invited or was invited used the same browser. */
export async function sharedBrowsers(wallet: string, network: string, { since }: Rules): Promise<Fact[]> {
  const db = supabaseAdmin;
  const own = await db.from('security_client_wallet_observations')
    .select('client_id,first_seen_at,last_seen_at').eq('wallet_address', wallet)
    .gte('last_seen_at', new Date(since).toISOString()).limit(100);
  if (own.error) throw own.error;
  const visits = new Map((own.data ?? []).map(row => [String(row.client_id), row as Seen]));
  if (!visits.size) return [];
  const near = await db.from('security_client_wallet_observations')
    .select('client_id,wallet_address,first_seen_at,last_seen_at').in('client_id', [...visits.keys()])
    .gte('last_seen_at', new Date(since).toISOString()).limit(500);
  if (near.error) throw near.error;
  const others = (near.data ?? []).map(row => ({ ...row, wallet: lower(row.wallet_address) }))
    .filter(row => row.wallet !== wallet);
  if (!others.length) return [];
  const wallets = [...new Set(others.map(row => row.wallet))];
  const [invited, inviting, testers] = await Promise.all([
    db.from('invitations').select('invitee_wallet').eq('activation_network', network)
      .gt('activation_block', 0).in('invitee_wallet', wallets),
    db.from('invitations').select('inviter_wallet').eq('activation_network', network)
      .gt('activation_block', 0).in('inviter_wallet', wallets),
    loadAnalyticsExcludedWallets([wallet, ...wallets]),
  ]);
  if (invited.error) throw invited.error;
  if (inviting.error) throw inviting.error;
  if (testers.has(wallet)) return [];
  const people = new Set([...(invited.data ?? []).map(row => lower(row.invitee_wallet)),
    ...(inviting.data ?? []).map(row => lower(row.inviter_wallet))]);
  return wallets.filter(other => people.has(other) && !testers.has(other)).flatMap((other): Fact[] => {
    const both = others.filter(row => row.wallet === other);
    const quick = both.some(row => changedQuickly(visits.get(String(row.client_id))!, row as Seen));
    const seen = Math.max(...both.flatMap(row => [Date.parse(row.last_seen_at),
      Date.parse(visits.get(String(row.client_id))!.last_seen_at)]));
    const fact = { related_wallet: other, evidence: { quick }, observed_at: new Date(seen).toISOString(), key: other };
    return [{ ...fact, signal_code: 'SHARED_BROWSER', automatic: true }, ...(quick ? [{ ...fact, signal_code: 'SHARED_BROWSER_QUICK' }] : [])];
  });
}

/**
 * Everything the friend sent straight to the inviter, one row per transfer. These rows accuse nobody:
 * the database adds them up under its own rule.
 */
export async function sentToInviter(
  wallet: string, inviter: string, from: number, to: number, { since, limits }: Rules, thor: ThorClient,
): Promise<Fact[]> {
  if (to < from) return [];
  const config = getVeBetterNetworkConfig();
  const range = { unit: 'block' as const, from, to };
  const tokens = { B3TR: config.b3trAddress, VOT3: config.vot3Address, VTHO: GAS_TOKEN };
  const [coins, ...logs] = await Promise.all([
    pages(async offset => await thor.logs.filterTransferLogs({ range, options: { offset, limit: PAGE }, order: 'asc',
      criteriaSet: [{ sender: wallet, recipient: inviter }] })),
    ...Object.values(tokens).map(address => events(thor, from, to,
      [{ address, topic0: TRANSFER_EVENT, topic1: topic(wallet), topic2: topic(inviter) }])),
  ]);
  const sent = Object.entries(tokens).flatMap(([asset, address], index) =>
    matchReturnTransfers(wallet, address.toLowerCase(), from, to, logs[index], [], new Set())
      .map(({ token }) => ({ ...token, asset })));
  for (const coin of coins) {
    const { sender, recipient, amount, meta } = coin;
    const tx = lower(meta?.txID);
    if (lower(sender) !== wallet || lower(recipient) !== inviter || !/^0x[0-9a-f]+$/iu.test(amount) ||
        !/^0x[0-9a-f]{64}$/u.test(tx) || !(meta.blockNumber >= from && meta.blockNumber <= to)) {
      throw new Error('Malformed or misattributed transfer');
    }
    if (BigInt(amount) > 0n) sent.push({ sink: inviter, block: meta.blockNumber, tx, second: meta.blockTimestamp,
      amountWei: BigInt(amount).toString(), asset: 'VET' });
  }
  // One transaction can hold several transfers of the same coin.
  const total = new Map<string, (typeof sent)[number]>();
  for (const row of sent) {
    const before = total.get(row.asset + row.tx);
    total.set(row.asset + row.tx, before
      ? { ...before, amountWei: (BigInt(before.amountWei) + BigInt(row.amountWei)).toString() } : row);
  }
  const back = [...total.values()].filter(row => row.second * 1000 >= since);
  // B3TR already asks for a review through the older family rule.
  const facts = (['VOT3', 'VET', 'VTHO'] as const).flatMap((asset): Fact[] => {
    const rows = back.filter(row => row.asset === asset);
    const wei = rows.reduce((sum, row) => sum + BigInt(row.amountWei), 0n);
    const last = rows.sort((a, b) => a.block - b.block).at(-1);
    return !last || wei < limits.returnWei[asset] ? [] : [{ signal_code: 'INVITEE_COIN_RETURN', related_wallet: inviter,
      observed_block: last.block, observed_at: at(last.second),
      evidence: { asset, totalWei: wei.toString() }, key: asset + ':' + last.tx }];
  });
  return [...facts, ...back.map((row): Fact => ({ signal_code: 'FRIEND_TO_INVITER', related_wallet: inviter, info: true,
    observed_block: row.block, observed_at: at(row.second),
    evidence: { tx: row.tx, asset: row.asset, amountWei: row.amountWei }, key: row.asset + ':' + row.tx }))];
}

/** The inviter still sent B3TR, VOT3 or VET after the friend had voted. Gas stays welcome, it pays for the weekly vote. */
export async function sentAfterVote(
  wallet: string, inviter: string, vote: number, from: number, to: number, { since, limits }: Rules, thor: ThorClient,
): Promise<Fact[]> {
  const start = Math.max(vote + 1, from);
  if (to < start) return [];
  const { b3trAddress, vot3Address } = getVeBetterNetworkConfig();
  const [tokens, coins] = await Promise.all([
    events(thor, start, to, [b3trAddress, vot3Address].map(address => ({ address: address.toLowerCase(),
      topic0: TRANSFER_EVENT, topic1: topic(inviter), topic2: topic(wallet) }))),
    pages(async offset => await thor.logs.filterTransferLogs({ range: { unit: 'block', from: start, to },
      options: { offset, limit: PAGE }, order: 'asc', criteriaSet: [{ sender: inviter, recipient: wallet }] })),
  ]);
  const sent = [
    ...tokens.map(log => ({ asset: lower(log.address) === b3trAddress.toLowerCase() ? 'B3TR' as const : 'VOT3' as const,
      wei: BigInt(log.data ?? '0x0'), block: Number(log.meta?.blockNumber), second: Number(log.meta?.blockTimestamp) })),
    ...coins.map(coin => ({ asset: 'VET' as const, wei: BigInt(coin.amount), block: coin.meta.blockNumber,
      second: coin.meta.blockTimestamp })),
  ].filter(row => row.second * 1000 >= since);
  return (['B3TR', 'VOT3', 'VET'] as const).flatMap((asset): Fact[] => {
    const rows = sent.filter(row => row.asset === asset).sort((a, b) => a.block - b.block);
    const wei = rows.reduce((sum, row) => sum + row.wei, 0n);
    const last = rows.at(-1);
    return !last || wei < limits.returnWei[asset] ? [] : [{ signal_code: 'INVITER_PAID_AFTER_VOTE', related_wallet: inviter,
      observed_block: last.block, observed_at: at(last.second), automatic: true,
      evidence: { asset, totalWei: wei.toString() }, key: asset }];
  });
}

// Every app reward on VeBetterDAO: amount, app, receiver, proof, distributor.
const REWARD_EVENT = '0x4811710b0c25cc7e05baf214b3a939cf893f1cbff4d0b219e680f069a4f204a2';
const SIDE_WALLETS = 5;
const REWARD_PAGES = 10;

async function appUses(wallets: string[], from: number, to: number, since: number, thor: ThorClient): Promise<Map<string, AppUse[]>> {
  const address = getVeBetterNetworkConfig().x2EarnRewardsPoolAddress.toLowerCase();
  const uses = new Map(wallets.map(wallet => [wallet, [] as AppUse[]]));
  for (let index = 0; index < wallets.length; index += SIDE_WALLETS) {
    const logs = await events(thor, from, to, wallets.slice(index, index + SIDE_WALLETS)
      .map(wallet => ({ address, topic0: REWARD_EVENT, topic2: topic(wallet) })), REWARD_PAGES);
    for (const log of logs) {
      const second = Number(log.meta?.blockTimestamp);
      if (second * 1000 >= since) uses.get('0x' + lower(log.topics?.[2]).slice(-40))?.push({ app: lower(log.topics?.[1]), second });
    }
  }
  return uses;
}

type Sibling = { code: string; wallet: string; start: number; end: number };

/** Other friends of the same inviter. */
async function siblingsOf(wallet: string, inviter: string, network: string, finalized: number, excluded: Set<string>): Promise<Sibling[]> {
  const { data, error } = await supabaseAdmin.from('invitations')
    .select('invite_code,invitee_wallet,activation_block,vote_completed_block').eq('activation_network', network)
    .eq('inviter_wallet', inviter).gt('activation_block', 0).order('activation_block', { ascending: false }).limit(MAX_FRIENDS);
  if (error) throw error;
  return (data ?? []).filter(row => row.invitee_wallet)
    .map(row => ({ code: String(row.invite_code), wallet: lower(row.invitee_wallet), start: Number(row.activation_block),
      end: row.vote_completed_block === null ? finalized : Number(row.vote_completed_block) }))
    .filter(row => row.wallet !== wallet && !excluded.has(row.wallet));
}

/** The friend and the inviter, or two friends of one inviter, going through the apps side by side on several days. */
export async function movedTogether(
  wallet: string, inviter: string, start: number, network: string, finalized: number,
  { since, limits }: Rules, excluded: Set<string>, thor: ThorClient,
): Promise<Fact[]> {
  const from = Math.max(start, finalized - limits.sideWindowDays * DAY_BLOCKS);
  const own = (await appUses([wallet], from, finalized, since, thor)).get(wallet)!;
  if (new Set(own.map(use => use.app)).size < limits.sideApps) return [];
  const siblings = await siblingsOf(wallet, inviter, network, finalized, excluded);
  const near = new Set([...(excluded.has(inviter) ? [] : [inviter]), ...siblings.map(row => row.wallet)]);
  return [...await appUses([...near], from, finalized, since, thor)].flatMap(([other, uses]): Fact[] => {
    const last = sideBySide(own, uses, limits);
    return last === null ? [] : [{ signal_code: 'MOVED_TOGETHER', related_wallet: other, observed_at: at(last), automatic: true,
      evidence: {}, key: other + ':' + Math.floor(last / 86_400) }];
  });
}

/** Two friends of one inviter doing their missions together. This only asks for a review. */
export async function didMissionsTogether(
  wallet: string, inviter: string, start: number, vote: number | null, network: string, finalized: number,
  { since, limits }: Rules, excluded: Set<string>, thor: ThorClient,
): Promise<Fact[]> {
  const end = Math.min(vote ?? finalized, finalized);
  const near = (await siblingsOf(wallet, inviter, network, finalized, excluded)).filter(row => row.start <= end && row.end >= start);
  const allowed = new Set(await withoutApproved(near.map(row => row.code)));
  const others = near.filter(row => allowed.has(row.code));
  if (!others.length) return [];
  const uses = await appUses([wallet, ...others.map(row => row.wallet)], start, end, since, thor);
  return others.filter(row => missionsTogether(uses.get(wallet)!, uses.get(row.wallet)!, limits)).map((row): Fact => ({
    signal_code: 'MISSIONS_TOGETHER', related_wallet: row.wallet, evidence: { otherInvites: [row.code] }, key: row.wallet }));
}

/** Exchanges and services receive from a crowd. Meeting there means nothing. */
export async function isBusyWallet(wallet: string, block: number, finalized: number, thor: ThorClient): Promise<boolean> {
  const range = { unit: 'block' as const, from: Math.max(1, block - 60_480), to: Math.min(finalized, block + 60_480) };
  const senders = new Set<string>();
  for (let offset = 0; offset < 5000; offset += 1000) {
    const logs = await thor.logs.filterRawEventLogs({ range, options: { offset, limit: 1000 }, order: 'asc',
      criteriaSet: [{ address: getVeBetterNetworkConfig().b3trAddress, topic0: TRANSFER_EVENT, topic2: topic(wallet) }] }) as Logs;
    for (const log of logs) if (BigInt(log.data ?? '0x0') >= MIN_B3TR_WEI) senders.add(String(log.topics?.[1]));
    if (senders.size >= BUSY_SENDERS) return true;
    if (logs.length < 1000) break;
  }
  return false;
}
