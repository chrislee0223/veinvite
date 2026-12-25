import 'server-only';

import { reserveXApiReadBudget } from '@/lib/rewards/rewardXPromotionApiBudget';

const X_POST_ID_PATTERN = /^[0-9]{1,32}$/u;
const REFERRAL_KEY_PATTERN = /^(?:[A-Za-z0-9_-]{16}|[A-Za-z0-9_-]{22,64})$/u;
const PROMOTION_TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const PROMOTION_QUERY_PARAM = 'xp';
const X_API_TIMEOUT_MS = 8_000;

type XReferencedPost = {
  id?: string;
  type?: string;
};

type XUrlEntity = {
  expanded_url?: string;
  unwound_url?: string;
};

type XPostData = {
  edit_history_tweet_ids?: string[];
  edit_history_post_ids?: string[];
  text?: string;
  id?: string;
  author_id?: string;
  created_at?: string;
  entities?: {
    urls?: XUrlEntity[];
  };
  referenced_tweets?: XReferencedPost[];
  referenced_posts?: XReferencedPost[];
};

export type XPromotionPostLookup =
  | {
      status: 'FOUND';
      editions?: string[];
      protectedAuthor?:boolean;
      text?: string;
      postId: string;
      authorId: string;
      createdAt: string;
      expandedUrls: string[];
      isOriginalPost: boolean;
    }
  | {
      status: 'NOT_FOUND';
      reason: 'POST_NOT_FOUND';
    }
  | {
      status: 'RETRY';
      reason:
        | 'X_API_NOT_CONFIGURED'
        | 'X_API_AUTH_FAILED'
        | 'X_API_RATE_LIMITED'
        | 'X_API_UNAVAILABLE'
        | 'X_API_RESPONSE_INVALID'
        | 'X_API_BUDGET_EXHAUSTED';
      // Safe diagnostic only. Never includes credentials, response bodies,
      // headers, or Post content.
      httpStatus?: number;
    };

export function parseXPostUrl(value: string): {
  postId: string;
  normalizedUrl: string;
} | null {
  let url: URL;

  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  if (
    url.protocol !== 'https:' ||
    !['x.com', 'www.x.com'].includes(url.hostname.toLowerCase())
  ) {
    return null;
  }

  const match =
    /^\/[^/?#]+\/status\/([0-9]{1,32})(?:\/.*)?$/u.exec(
      url.pathname,
    );

  if (!match || !X_POST_ID_PATTERN.test(match[1])) {
    return null;
  }

  return {
    postId: match[1],
    normalizedUrl: url.toString(),
  };
}

function safeExpandedUrls(data: XPostData): string[] {
  const urls = data.entities?.urls;

  if (!Array.isArray(urls)) return [];

  return Array.from(
    new Set(
      urls
        .map((item) =>
          typeof item?.expanded_url === 'string'
            ? item.expanded_url.trim()
            : '',
        )
        .filter(Boolean),
    ),
  );
}

export function findVeInvitePromotionUrl(
  expandedUrls: string[],
  shareToken: string,
): string | null {
  const token = shareToken.trim().toLowerCase();

  if (!PROMOTION_TOKEN_PATTERN.test(token)) {
    return null;
  }

  for (const candidate of expandedUrls) {
    try {
      const url = new URL(candidate);

      if (
        url.protocol !== 'https:' ||
        url.hostname.toLowerCase() !== 'veinvite.vercel.app'
      ) {
        continue;
      }

      const match =
        /^\/s\/([^/?#]+)\/?$/u.exec(url.pathname);
      if (
        !match ||
        !REFERRAL_KEY_PATTERN.test(match[1])
      ) {
        continue;
      }

      const promotionTokens =
        url.searchParams.getAll(
          PROMOTION_QUERY_PARAM,
        );

      if (
        promotionTokens.length !== 1 ||
        promotionTokens[0]?.trim().toLowerCase() !== token
      ) {
        continue;
      }

      return url.toString();
    } catch {
      // Ignore malformed X entity URLs.
    }
  }

  return null;
}

export async function lookupXPromotionPost(
  postId: string,
  grouped = false,
): Promise<XPromotionPostLookup> {
  if (!X_POST_ID_PATTERN.test(postId)) {
    return {
      status: 'RETRY',
      reason: 'X_API_RESPONSE_INVALID',
    };
  }

  const bearerToken =
    process.env.X_API_BEARER_TOKEN?.trim();

  if (!bearerToken) {
    return {
      status: 'RETRY',
      reason: 'X_API_NOT_CONFIGURED',
    };
  }

  // Every Post lookup (initial, final, manual, or external readiness) shares
  // the same monthly ceiling. Budget is reserved pessimistically per call.
  if (!await reserveXApiReadBudget('POST_LOOKUP')) {
    return { status: 'RETRY', reason: 'X_API_BUDGET_EXHAUSTED' };
  }

  const endpoint =
    new URL(`https://api.x.com/2/tweets/${postId}`);

  endpoint.searchParams.set(
    'tweet.fields',
    [
      'created_at',
      'entities',
      'author_id',
      'referenced_tweets',
      ...(grouped?['edit_history_tweet_ids']:[]),
    ].join(','),
  );

  if(grouped) {
    endpoint.searchParams.set('expansions','author_id');
    endpoint.searchParams.set('user.fields','protected');
  }
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    X_API_TIMEOUT_MS,
  );

  let response: Response;

  try {
    const init: RequestInit = {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
    };
    response = await fetch(endpoint, init);
    if (response.status === 400) {
      // Some X API versions accept legacy tweet.fields, while the current
      // documented contract uses post.fields + author/reference expansions.
      // Each network call gets its own worst-case budget reservation. The
      // fallback is never sent if it would breach our $5/month cap.
      if (!await reserveXApiReadBudget('POST_LOOKUP')) {
        return { status: 'RETRY', reason: 'X_API_BUDGET_EXHAUSTED' };
      }
      const currentEndpoint = new URL(endpoint);
      currentEndpoint.searchParams.delete('tweet.fields');
      // The edit history comes by default and is not a listed post.fields value.
      currentEndpoint.searchParams.set('post.fields', 'created_at,entities');
      currentEndpoint.searchParams.set('expansions', 'author_id,referenced_posts');
      response = await fetch(currentEndpoint, init);
    }
  } catch {
    return {
      status: 'RETRY',
      reason: 'X_API_UNAVAILABLE',
    };
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 404) {
    return {
      status: 'NOT_FOUND',
      reason: 'POST_NOT_FOUND',
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      status: 'RETRY',
      reason: 'X_API_AUTH_FAILED',
      httpStatus: response.status,
    };
  }

  if (response.status === 429) {
    return {
      status: 'RETRY',
      reason: 'X_API_RATE_LIMITED',
      httpStatus: response.status,
    };
  }

  if (!response.ok) {
    return {
      status: 'RETRY',
      reason: 'X_API_UNAVAILABLE',
      httpStatus: response.status,
    };
  }

  let payload: unknown;

  try {
    payload = await response.json();
  } catch {
    return {
      status: 'RETRY',
      reason: 'X_API_RESPONSE_INVALID',
      httpStatus: response.status,
    };
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    return {
      status: 'RETRY',
      reason: 'X_API_RESPONSE_INVALID',
      httpStatus: response.status,
    };
  }

  const data =
    (payload as { data?: XPostData }).data;

  if (
    !data ||
    data.id !== postId ||
    typeof data.author_id !== 'string' ||
    !X_POST_ID_PATTERN.test(data.author_id) ||
    typeof data.created_at !== 'string' ||
    Number.isNaN(Date.parse(data.created_at))
  ) {
    return {
      status: 'RETRY',
      reason: 'X_API_RESPONSE_INVALID',
      httpStatus: response.status,
    };
  }

  const details=payload as {errors?:unknown;includes?:{users?:{id?:string;protected?:boolean}[]}};
  const users=details.includes?.users;
  const profile=Array.isArray(users)?users.find(user=>user?.id===data.author_id):undefined;
  // X answers with post names when asked with post.fields.
  const editions=data.edit_history_tweet_ids??data.edit_history_post_ids;
  if(grouped && (details.errors!==undefined||!Array.isArray(editions)||!editions.includes(data.id)||
      !editions.length||editions.length>6||new Set(editions).size!==editions.length||
      !editions.every(id=>typeof id==='string'&&X_POST_ID_PATTERN.test(id))||
      typeof profile?.protected!=='boolean'||!data.text||typeof data.text!=='string'||
      (data.entities?.urls!==undefined&&!Array.isArray(data.entities.urls))||
      data.entities?.urls?.some(item=>!item?.expanded_url)||
      (data.referenced_tweets!==undefined&&!Array.isArray(data.referenced_tweets))||
      (data.referenced_posts!==undefined&&!Array.isArray(data.referenced_posts)))) {
    return {status:'RETRY',reason:'X_API_RESPONSE_INVALID'};
  }

  return {
    status: 'FOUND',
    ...(grouped?{editions,protectedAuthor:profile?.protected}:{}),
    postId: data.id,
    ...(typeof data.text==='string'?{text:data.text}:{}),
    authorId: data.author_id,
    createdAt: new Date(data.created_at).toISOString(),
    expandedUrls: safeExpandedUrls(data),
    isOriginalPost:
      (!Array.isArray(data.referenced_tweets) ||
       data.referenced_tweets.length === 0) &&
      (!Array.isArray(data.referenced_posts) ||
       data.referenced_posts.length === 0),
  };
}

// A missing post alone never proves deletion or account protection.
export async function groupedAuthorVisibility(author:string) {
  const bearer=process.env.X_API_BEARER_TOKEN?.trim();
  if(!bearer||!/^\d{1,19}$/.test(author)||!await reserveXApiReadBudget('OAUTH_USER')) return 'UNKNOWN';
  try {
    const response=await fetch('https://api.x.com/2/users/'+author+'?user.fields=protected',{
      headers:{Authorization:'Bearer '+bearer,Accept:'application/json'},
      signal:AbortSignal.timeout(X_API_TIMEOUT_MS),cache:'no-store',
    });
    if(!response.ok) return 'UNKNOWN';
    const result=await response.json();
    if(result?.errors!==undefined||result?.data?.id!==author||typeof result.data.protected!=='boolean') return 'UNKNOWN';
    return result.data.protected?'PRIVATE':'PUBLIC';
  } catch {return 'UNKNOWN'}
}
