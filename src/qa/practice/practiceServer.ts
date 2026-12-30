import type {InviteNotificationHistoryItem} from '@/lib/notifications/inviteNotificationHistory';
import type {WalletRound} from '@/lib/rewards/multilevelSharePolicy';
import type {RoundPayment} from '@/lib/rewards/roundRewardHistory';
import type {PracticeSituation} from './situations';

export const PRACTICE_WALLET = '0x' + '1'.repeat(40);
const HOUR = 3_600_000;
const PAYMENT_MS = 5_000;
const ROUND = 128;
const friend = (digit: number) => '0x' + String(digit).repeat(40);
const wei = (cents: number) => String(BigInt(cents) * 10n ** 16n);
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
const tx = '0x' + 'a'.repeat(64);

type Offer = WalletRound['offers'][number];
type Result = NonNullable<WalletRound['shareResults']>[number];

const breakdown: WalletRound['breakdown'] = [
  {category: 'onboarding', baseClaimWei: wei(2_700), xShareHeldWei: wei(300)},
  {category: 'active', baseClaimWei: wei(900), xShareHeldWei: wei(100)},
];
const base = wei(3_600);
const extra = {onboarding: wei(300), active: wei(100), leader: wei(50)};

function offers(change: Partial<Offer> = {}): Offer[] {
  return breakdown.map(({category}, index) => ({
    category, token: 'practice' + index, amount: extra[category], deadline: later(20 * HOUR), state: 'OFFERED', checkAt: null,
    link: 'https://veinvite.vercel.app/s/abcdefghijklmnop?xp=practice' + index + '&card=' + category, ...change,
  }));
}

const result = (category: Result['category'], state: Result['state'], reason?: Result['reason']): Result =>
  ({category, state, amount: extra[category], reason});

function startingRounds(situation: PracticeSituation, closes: string, locale: string): WalletRound[] {
  const row = (state: WalletRound['state'], change: Partial<WalletRound> = {}, round = ROUND): WalletRound =>
    ({round, closes, base, state, breakdown, offers: [], shareResults: [], ...change});
  switch (situation) {
    case 'claim': case 'ending': case 'claim-error': case 'load-error': return [row('OPEN')];
    case 'offset': return [row('OPEN', {breakdown: breakdown.map(part => ({...part, offsetWei: wei(500)}))})];
    case 'processing': return [row('RESERVED')];
    case 'share': return [row('CONFIRMED', {offers: offers()})];
    case 'connect': return [row('CONFIRMED', {offers: offers({link: undefined}), connectUrl: '/qa/practice?situation=share&locale=' + locale})];
    case 'holding': return [row('CONFIRMED', {offers: offers({state: 'HOLDING', checkAt: later(15 * HOUR)})})];
    case 'review': return [row('CONFIRMED', {offers: offers({state: 'HOLDING', checkAt: later(15 * HOUR), review: true})})];
    case 'missed': return [row('CONFIRMED', {offers: offers({deadline: later(-HOUR)})})];
    case 'results': return [row('CONFIRMED', {shareResults: [result('onboarding', 'QUEUED'), result('active', 'PAID')]}),
      row('CONFIRMED', {shareResults: [result('onboarding', 'PAID'), result('active', 'REVIEW')]}, ROUND - 1)];
    case 'returned': return [row('CONFIRMED', {shareResults: [result('onboarding', 'RETURNED', 'UNSHARED'), result('active', 'RETURNED', 'DELETED')]}),
      row('CONFIRMED', {shareResults: [result('onboarding', 'RETURNED', 'PRIVATE'), result('active', 'RETURNED', 'EDITED')]}, ROUND - 1)];
    default: return [];
  }
}

const history: RoundPayment[] = [{
  round: ROUND - 2, paidAt: '2026-12-10T03:20:00Z', base, received: wei(3_900), tx, breakdown,
  shares: [
    {category: 'onboarding', amount: extra.onboarding, state: 'PAID', paidAt: '2026-12-12T05:10:00Z', tx},
    {category: 'active', amount: extra.active, state: 'RETURNED', paidAt: null, tx: null},
  ],
}];

function friendNews(): InviteNotificationHistoryItem[] {
  return (['VOT3_CONVERTED', 'DAPP_PROGRESS', 'INVITE_ACCEPTED'] as const).map((kind, index) => ({
    id: String(index + 1), inviteCode: 'PRACTICE0' + index, kind, stage: 3 - index, eventAt: later(-(index + 1) * HOUR),
    rewardAmountWei: null, dappProgress: kind === 'DAPP_PROGRESS' ? 2 : null, collapsedProgress: false,
    friendWallet: friend(3), readAt: null,
  }));
}

/**
 * Plays the server inside the page. Nothing leaves the browser: an address without an answer here fails.
 * Every page load starts the situation again.
 */
export function createPracticeServer(situation: PracticeSituation, locale: string) {
  const closes = later(situation === 'ending' ? 20_000 : 4 * 24 * HOUR);
  let rounds = startingRounds(situation, closes, locale);
  let seen = false;
  let refuseClaim = situation === 'claim-error';
  let loadFailures = situation === 'load-error' ? 1 : 0;
  let paidAt = Infinity;
  const news = situation === 'friend-news' ? friendNews() : [];
  const json = (body: unknown, status = 200) => Response.json(body, {status});
  const unavailable = () => json({result: 'UNAVAILABLE'}, 503);

  function current() {
    if (situation === 'ending' && Date.parse(closes) <= Date.now()) rounds = rounds.filter(row => row.state !== 'OPEN');
    if (Date.now() >= paidAt) {
      rounds = rounds.map(row => row.state === 'RESERVED' ? {...row, arrived: true, offers: offers()} : row);
      paidAt = Infinity;
    }
    return rounds;
  }

  function pool() {
    const waiting = situation === 'pool-checking' ? 'CHECKING' : situation === 'pool-delayed' ? 'DELAYED' : null;
    return {round: ROUND + 1, closes: later(4 * 24 * HOUR), successes: situation === 'pool-first' ? 0 : 12,
      state: waiting ?? 'READY', pool: waiting ? null : situation === 'pool-first' ? '0' : wei(1_250_000),
      ...(situation === 'pool-first' ? {sharedBefore: true} : {})};
  }

  function claims(url: URL, body: {component?: string} | null) {
    if (body) {
      if (body.component === 'SEEN') { seen = true; return json({result: 'SEEN'}); }
      if (refuseClaim) { refuseClaim = false; return unavailable(); }
      if (!current().some(row => row.state === 'OPEN')) return json({result: 'UNAVAILABLE'}, 404);
      rounds = rounds.map(row => row.state === 'OPEN' ? {...row, state: 'RESERVED'} : row);
      paidAt = Date.now() + PAYMENT_MS;
      return json({result: 'RESERVED'});
    }
    const panel = url.searchParams.get('panel');
    if (panel === 'pool') return json(pool());
    if (panel === 'notice') {
      return json({notice: current().some(row => row.state === 'OPEN') ? {round: ROUND, closes, base, breakdown, seen} : null});
    }
    if (panel === 'history') return json({rows: situation === 'none' ? [] : history, next: null});
    if (panel === 'stats') {
      return json({round: ROUND + 1, closes: later(4 * 24 * HOUR), poolState: 'READY', qualified: true,
        ...(situation === 'pool-first' ? {sharedBefore: true} : {}),
        levels: [1, 2, 3, 4, 5].map(depth => ({depth, total: 16 - 3 * depth, active: 12 - 2 * depth, blocked: 0,
          eligible: 12 - 2 * depth, estimate: wei(1_500 - 200 * depth)}))});
    }
    if (panel === 'ranks') {
      const byCountry = url.searchParams.get('country') === '1';
      return json({round: ROUND + 1, totals: {joined: 8, active: 1}, rows: [friend(2), friend(3), PRACTICE_WALLET, friend(4)].map((id, index) => ({
        id: byCountry ? ['KR', 'US', 'JP', 'DE'][index] : id, rank: index + 1, invited: 4 - index, active: 35 - 8 * index,
        total: wei(12_050 - 3_000 * index), onboarding: wei(9_000 - 2_500 * index), activity: wei(2_050 - 400 * index),
        leader: wei(1_000 - 100 * index), trophy: index === 0 && !byCountry}))});
    }
    if (loadFailures > 0) { loadFailures -= 1; return unavailable(); }
    return json({rows: [], after: null, waiting: 12, rounds: current(), owedWei: situation === 'offset' ? wei(3_089) : '0'});
  }

  function answer(url: URL, body: {component?: string} | null): Response {
    switch (url.pathname) {
      case '/api/rewards/multilevel/claims': return claims(url, body);
      case '/api/notifications': return json({notification: null, notifications: [], unreadCount: 0});
      case '/api/notifications/history':
        if (body) news.forEach(item => { item.readAt ??= new Date().toISOString(); });
        return json({items: news, unreadCount: news.filter(item => !item.readAt).length, nextCursor: null});
      case '/api/invites': return json({invites: situation !== 'friend' ? [] : [{
        code: 'PRACTICE01', inviterAddress: PRACTICE_WALLET, inviteeAddress: friend(3), status: 'ACTIVATING', inviteSlot: 1,
        createdAt: later(-30 * HOUR), updatedAt: later(-HOUR), rewardEligibility: 'NONE', sybilStatus: 'CLEAR',
        appsCompleted: 2, vot3Converted: false, voteCompleted: false}]});
      case '/api/invites/mine': return json({mission: null});
      case '/api/referral-links': return json({referralLink: {key: 'abcdefghijklmnop', createdAt: '2026-12-01T00:00:00Z', slotsAvailable: 2}});
      case '/api/network/slots': return json({slots: [1, 2].map(slot => ({slot, state: 'AVAILABLE', inviteeWallet: null, completedSteps: 0, totalSteps: 5}))});
      case '/api/network/public': {
        // Somebody from the leaderboard. Everybody in the practice app has the same three friends.
        const root = url.searchParams.get('wallet')?.toLowerCase() ?? friend(2);
        const focus = url.searchParams.get('focus')?.toLowerCase() ?? root;
        const inside = focus !== root;
        return json({rootWallet: root, focusWallet: focus, focusDepth: inside ? 1 : 0, invitedBy: inside ? root : null,
          breadcrumb: inside ? [root, focus] : [root], summary: {network: inside ? 0 : 4, direct: inside ? 0 : 3, qualified: 0, depth: 1},
          children: inside ? [] : [5, 6, 7].map(digit => ({wallet: friend(digit), status: 'REWARDED', joinedAt: '2026-12-05T00:00:00Z',
            network: 0, direct: 0, qualified: 1, depth: 1})),
          searchResults: [], depthLimitReached: false, publishedLayout: null});
      }
      case '/api/network': {
        // A friend's own network, to try going in and out.
        const focus = [2, 3].find(digit => url.searchParams.get('focus')?.toLowerCase() === friend(digit));
        if (focus) return json({rootWallet: PRACTICE_WALLET, focusWallet: friend(focus), focusDepth: 1, invitedBy: PRACTICE_WALLET,
          breadcrumb: [PRACTICE_WALLET, friend(focus)], summary: {network: 4 - focus, direct: 4 - focus, qualified: 1, depth: 1},
          children: (focus === 2 ? [5, 6] : [7]).map(digit => ({wallet: friend(digit), status: 'REWARDED', joinedAt: '2026-12-05T00:00:00Z',
            network: 0, direct: 0, qualified: 1, depth: 1, live: digit === 5, friendsLive: 0})),
          searchResults: [], depthLimitReached: false, publishedLayout: null, publicLayoutPublishingEnabled: false});
        return json({rootWallet: PRACTICE_WALLET, focusWallet: PRACTICE_WALLET, focusDepth: 0, invitedBy: null,
        breadcrumb: [PRACTICE_WALLET], summary: {network: 15, direct: 3, qualified: 12, depth: 3},
        children: [2, 3, 4].map(digit => ({wallet: friend(digit), status: digit === 4 ? 'IN_PROGRESS' : 'REWARDED',
          joinedAt: '2026-12-01T00:00:00Z', network: 4 - digit, direct: 4 - digit, qualified: 1, depth: 1, live: digit !== 3, friendsLive: digit === 2 ? 1 : 0})),
        searchResults: [], depthLimitReached: false, publishedLayout: null, publicLayoutPublishingEnabled: false});
      }
      default: return unavailable();
    }
  }

  return {
    answer,
    /** What the scheduled X check does after a post has been found. */
    postOnX() {
      rounds = rounds.map(row => ({...row, offers: row.offers.map(offer => offer.state === 'OFFERED'
        ? {...offer, state: 'HOLDING', checkAt: later(24 * HOUR)} : offer)}));
    },
  };
}
