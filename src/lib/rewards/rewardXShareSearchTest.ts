import 'server-only';
import { capturePostHogEvent } from '@/lib/posthogAnalyticsServer';
import { enforceRateLimits } from '@/lib/rateLimitServer';
import { reserveXApiReadBudget } from './rewardXPromotionApiBudget';

/**
 * A test that ends by itself: can X search find one post by the unique part of its VeInvite link?
 * If so, a member could share without connecting an X account first. It reads public posts only,
 * once a day, inside the monthly X budget. It keeps counts, never a post, an author or a link,
 * and touches no reward.
 */
const TEST_ENDS = Date.parse('2027-01-08T00:00:00Z');
const SITE = 'veinvite.vercel.app';
type Post = { id?: string; entities?: { urls?: { expanded_url?: string; unwound_url?: string }[] } };

async function search(query: string): Promise<{ posts: Post[]; status: number }> {
  // Reserved before the request, for the ten posts one page can return.
  if (!await reserveXApiReadBudget('TIMELINE')) return { posts: [], status: -1 };
  const url = new URL('https://api.x.com/2/tweets/search/recent');
  url.searchParams.set('query', query);
  url.searchParams.set('tweet.fields', 'entities');
  url.searchParams.set('max_results', '10');
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.X_API_BEARER_TOKEN?.trim() ?? ''}`, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return { posts: [], status: response.status };
    const body = await response.json() as { data?: Post[] };
    return { posts: Array.isArray(body.data) ? body.data : [], status: response.status };
  } catch {
    return { posts: [], status: 0 };
  }
}

/** The part of a VeInvite link that no other link has: the reward token, or else the member's key. */
export function uniqueLinkPart(post: Post): { kind: 'token' | 'key'; part: string } | null {
  let key: string | null = null;
  for (const entry of post.entities?.urls ?? []) {
    try {
      const url = new URL(entry.unwound_url ?? entry.expanded_url ?? '');
      if (url.hostname !== SITE) continue;
      const token = url.searchParams.get('xp');
      if (token && /^[0-9a-f-]{36}$/iu.test(token)) return { kind: 'token', part: token };
      key ??= /^\/[rs]\/([\w-]{16,64})\/?$/u.exec(url.pathname)?.[1] ?? null;
    } catch {
      // Not a full address.
    }
  }
  return key ? { kind: 'key', part: key } : null;
}

export async function runXShareSearchTest(now = Date.now()): Promise<void> {
  if (now >= TEST_ENDS || !process.env.X_API_BEARER_TOKEN?.trim()) return;
  if (await enforceRateLimits([{
    scope: 'x_share_search_test', subject: 'veinvite', limit: 1, windowSeconds: 86_400,
  }])) return;
  const all = await search(`url:"${SITE}" -is:retweet`);
  const candidates = all.posts.map(post => ({ id: post.id, unique: uniqueLinkPart(post) })).filter(c => c.unique);
  const chosen = candidates.find(c => c.unique!.kind === 'token') ?? candidates[0];
  const one = chosen ? await search(`url:"${chosen.unique!.part}" -is:retweet`) : null;
  await capturePostHogEvent({
    event: 'x_share_search_test', distinctId: 'veinvite-x-share-search-test',
    properties: {
      site_status: all.status, site_posts: all.posts.length,
      searched_by: chosen?.unique?.kind ?? 'nothing',
      part_status: one?.status ?? -2, part_posts: one?.posts.length ?? 0,
      part_found: Boolean(one?.posts.some(post => post.id === chosen?.id)),
    },
  });
}
