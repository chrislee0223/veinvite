import 'server-only';
import {reserveXApiReadBudget} from './rewardXPromotionApiBudget';
import {parseTokenSearch,type TokenSearchRead} from './multilevelConnectionlessPolicy';

export async function readOfferTokenSearch(token:string,opened:string):Promise<TokenSearchRead> {
  const retry={status:'RETRY'} as const;
  const start=Date.parse(opened),now=Date.now();
  const bearer=process.env.X_API_BEARER_TOKEN?.trim();
  if(!bearer||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(token)||
    !Number.isFinite(start)||start>=now||start<now-7*86400000+60000) return retry;
  if(!await reserveXApiReadBudget('TIMELINE')) return retry;
  const endpoint=new URL('https://api.x.com/2/tweets/search/recent');
  endpoint.searchParams.set('query','url:"'+token+'" -is:retweet');
  endpoint.searchParams.set('max_results','10');
  endpoint.searchParams.set('tweet.fields','created_at');
  endpoint.searchParams.set('start_time',new Date(Math.floor(start/1000)*1000).toISOString());
  const end=Math.ceil((start+86400000)/1000)*1000+1000;
  if(end<now-60000) endpoint.searchParams.set('end_time',new Date(end).toISOString());
  try {
    const response=await fetch(endpoint,{headers:{Authorization:'Bearer '+bearer,Accept:'application/json'},
      cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!response.ok) return retry;
    return parseTokenSearch(await response.json());
  } catch {return retry;}
}
