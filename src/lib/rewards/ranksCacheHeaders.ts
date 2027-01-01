import type { CommunityTotals } from './communityTotals.ts';

export const RANKS_CACHE_SECONDS = 15;

/** Only the canonical public table queries are eligible for shared caching. */
export function ranksCacheHeaders(
  query: URLSearchParams,
  ranks: { closes?: unknown; rows?: unknown; round?: unknown },
  totals: CommunityTotals | undefined,
  now = Date.now(),
  rawQuery = query.toString(),
): Record<string, string> {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  const country = query.get('country'), all = query.get('all'), sort = query.get('sort'), page = query.get('page');
  if (!totals || !Array.isArray(ranks.rows) || !Number.isSafeInteger(ranks.round) ||
      Number(ranks.round) < 1 || (country !== '0' && country !== '1') ||
      (all !== '0' && all !== '1') || !page || !/^(0|[1-9]\d{0,4})$/.test(page) ||
      (country === '1' ? sort !== 'active' && sort !== 'invited' : sort !== 'total') ||
      (page !== '0' && ranks.rows.length === 0) || (country === '1' && Number(page) > 10)) return headers;
  const canonical = 'panel=ranks&country='+country+'&all='+all+'&sort='+sort+'&page='+page;
  if (query.toString() !== canonical || rawQuery !== canonical) return headers;
  const seconds = typeof ranks.closes === 'string'
    ? Math.min(RANKS_CACHE_SECONDS, Math.floor((Date.parse(ranks.closes) - now) / 1000)) : 0;
  if (seconds > 0) headers['Vercel-CDN-Cache-Control'] = 'public, s-maxage='+seconds;
  return headers;
}
