import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NetworkBranchCache } from '../src/lib/networkBranchCache.ts';
import { offsetAnswer, rememberOffset, consumeOffsetRetry, OFFSET_RETRY_MS } from '../src/lib/rewards/offsetReadState.ts';
import { ranksCacheHeaders } from '../src/lib/rewards/ranksCacheHeaders.ts';
import { inFlightRead, limitedRead, timedSharedRead } from '../src/lib/sharedRequest.ts';
import { readBallotAnswer, ballotAfterRead, ballotForSubmission } from '../src/lib/memberScreenWaits.ts';
import { ranksQuery, readPanel, keptPanel, paidRanksRecheck } from '../src/lib/rewards/previewPanelCache.ts';

const source = path => readFileSync(path, 'utf8');
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };

test('branch revisit is immediate; only stale data is read again and an unavailable read retains the graph', async () => {
  let now=0, calls=0;
  const cache=new NetworkBranchCache(()=>now);
  const read=async value=>cache.read('a',async()=>{calls++;return value;});
  const first=await read({count:1});
  assert.ok(cache.put('a',first,first,true));
  now=59_999;
  assert.equal(cache.stale('a'),false);
  assert.deepEqual(cache.get('a'),{count:1});
  assert.equal(calls,1);
  now=60_000;
  assert.equal(cache.stale('a'),true);
  const next=deferred();
  const refresh=cache.read('a',()=>{calls++;return next.promise;});
  assert.deepEqual(cache.get('a'),{count:1});
  next.resolve({count:2});
  const fresh=await refresh;
  assert.ok(cache.put('a',fresh,fresh,true));
  assert.deepEqual(cache.get('a'),{count:2});
  assert.equal(calls,2);
  now+=60_000;
  await assert.rejects(cache.read('a',async()=>{throw Error('timeout');}));
  assert.deepEqual(cache.get('a'),{count:2});
  assert.equal(cache.stale('a'),true);
});

test('a removed branch is evicted, superseded results and reads from a former root are ignored',async()=>{
  const cache=new NetworkBranchCache();
  const first=await cache.read('a',async()=>({count:1}));
  cache.put('a',first,first,true);
  const slow=deferred(), older=cache.read('a',()=>slow.promise);
  const rejected=assert.rejects(older,{name:'SupersededBranchRead'});
  const newer=await cache.read('a',async()=>({count:3}));
  cache.put('a',newer,newer,true);
  slow.resolve({count:2});
  await rejected;
  assert.equal(cache.get('a').count,3);
  await assert.rejects(cache.read('a',async()=>{throw Object.assign(Error('not found'),{code:'FOCUS_NOT_FOUND'});}),{code:'FOCUS_NOT_FOUND'});
  cache.delete('a');
  assert.equal(cache.get('a'),undefined);
  assert.equal(cache.put('a',newer,newer,true),false);
  const late=deferred(), pending=cache.read('a',()=>late.promise);
  const oldRoot=assert.rejects(pending,{name:'SupersededBranchRead'});
  cache.clear();late.resolve({count:4});await oldRoot;
  assert.equal(cache.get('a'),undefined);
});

test('slot freshness is measured from the last known slots, never from a failed slot read',async()=>{
  let now=0;const cache=new NetworkBranchCache(()=>now);
  const first=await cache.read('a',async()=>({slots:1}));
  cache.put('a',first,first,true);
  now=299_999;
  const failure=await cache.read('a',async()=>({slots:null}));
  assert.equal(cache.slotsFresh('a'),true);
  cache.put('a',failure,first,false);
  now=300_001;assert.equal(cache.slotsFresh('a'),false);
});

test('unknown offset is distinct from exact zero and compatibility response',()=>{
  assert.equal(offsetAnswer({outstandingWei:'0'}),'0');
  assert.equal(offsetAnswer(null,{code:'PGRST202'}),'0');
  for(const invalid of [null,{}, {outstandingWei:0},{outstandingWei:'-1'}]) assert.equal(offsetAnswer(invalid),null);
  assert.equal(offsetAnswer({outstandingWei:'7'},{code:'OTHER'}),null);
  assert.equal(offsetAnswer({outstandingWei:'123456789012345678901234567890'}),'123456789012345678901234567890');
});

test('offset retains a same-wallet value, never carries another wallet, and only retries an unknown streak once',()=>{
  let state=rememberOffset(null,'a','7',0);
  state=rememberOffset(state,'a',null,1);assert.equal(state.value,'7');assert.equal(state.retryAt,null);
  state=rememberOffset(state,'a','0',2);assert.equal(state.value,'0');
  state=rememberOffset(state,'b',null,3);
  assert.equal(state.value,null);assert.equal(state.retryAt,3+OFFSET_RETRY_MS);
  state=rememberOffset(state,'b',null,1000);assert.equal(state.retryAt,3+OFFSET_RETRY_MS);
  state=consumeOffsetRetry(state,3+OFFSET_RETRY_MS);
  state=rememberOffset(state,'b',null,100_000);assert.equal(state.retryAt,null);
  state=rememberOffset(state,'b','9',150_000);assert.equal(state.retried,false);assert.equal(state.value,'9');
});

test('public rank caching only includes complete, canonical, unexpired tables',()=>{
  const now=1_000_000, totals={joined:2,active:1};
  const q=new URLSearchParams(ranksQuery(false,false));
  const row={round:132,rows:[],closes:new Date(now+60_000).toISOString()};
  const cache=(query=q,data=row,summary=totals)=>ranksCacheHeaders(query,data,summary,now);
  const noStore={'Cache-Control':'no-store'};
  assert.deepEqual(cache(),{...noStore,'Vercel-CDN-Cache-Control':'public, s-maxage=15'});
  assert.deepEqual(cache(q,{...row,closes:new Date(now+10_000).toISOString()}),{...noStore,'Vercel-CDN-Cache-Control':'public, s-maxage=10'});
  assert.deepEqual(ranksCacheHeaders(q,row,undefined,now),noStore);
  for(const data of [{...row,closes:new Date(now).toISOString()},{...row,closes:undefined},{...row,rows:null},{...row,round:null}]) assert.deepEqual(cache(q,data),noStore);
  for(const query of ['panel=stats','panel=pool','panel=notice','panel=history','panel=ranks&country=0&all=0&sort=invalid&page=0','panel=ranks&country=0&all=0&sort=total&page=99999',ranksQuery(true,true,'active',11),q+'&extra=1',q+'&page=0']) assert.deepEqual(cache(new URLSearchParams(query)),noStore);
  assert.deepEqual(ranksCacheHeaders(q,row,totals,now,q.toString().replace('country=0','country=%30')),noStore);
  assert.deepEqual(cache(new URLSearchParams(ranksQuery(true,true,'invited'))),{...noStore,'Vercel-CDN-Cache-Control':'public, s-maxage=15'});
});

test('ranks use the shared CDN without extending freshness by the age of the response; private reads stay no-store',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1_000_000});
  const query=ranksQuery(false,true,'total',2);
  t.mock.method(globalThis,'fetch',async(_url,init)=>{
    assert.equal(init.cache,'default');
    return Response.json({round:132,rows:[{}],closes:new Date(Date.now()+60_000).toISOString()},{headers:{Age:'10'}});
  });
  await readPanel(query);
  assert.equal(keptPanel(query).fresh,true);
  assert.equal(paidRanksRecheck(query,keptPanel(query),false),5000);
  assert.equal(paidRanksRecheck(query,keptPanel(query),true),null);
  t.mock.timers.tick(5_000);
  assert.equal(keptPanel(query).fresh,false);
  t.mock.timers.tick(55_000);
  assert.equal(keptPanel(query),undefined);
});

test('30 permitted requests share in-flight wallet work; request 31 does not read; results never cross wallets',async()=>{
  const counts=new Map(), waits=new Map(), reads=new Map();
  const limit=async wallet=>{const n=(counts.get(wallet)??0)+1;counts.set(wallet,n);return n>30?{status:429}:null;};
  const shared=inFlightRead(async wallet=>{
    reads.set(wallet,(reads.get(wallet)??0)+1);
    const wait=deferred();waits.set(wallet,wait);return wait.promise;
  });
  const requests=Array.from({length:30},()=>limitedRead('a',limit,shared));
  const other=limitedRead('b',limit,shared);
  assert.deepEqual(await limitedRead('a',limit,shared),{limited:{status:429}});
  assert.deepEqual([...reads],[['a',1],['b',1]]);
  waits.get('a').resolve('A'); waits.get('b').resolve('B');
  assert.deepEqual(await Promise.all(requests),Array(30).fill({data:'A'}));
  assert.deepEqual(await other,{data:'B'});
  const again=limitedRead('b',limit,shared);
  for(let i=0;i<4;i++) await Promise.resolve();
  waits.get('b').resolve('new B');
  assert.deepEqual(await again,{data:'new B'});
  assert.equal(reads.get('b'),2);
  assert.deepEqual(await limitedRead('b',async()=>({status:503}),shared),{limited:{status:503}});
  assert.equal(reads.get('b'),2);
});

test('429 and 503 are unavailable ballot reads, never a null ballot or permission to submit',async t=>{
  const previous={roundId:132,contract:'0x'+'1'.repeat(40),apps:[],chosen:[],powerWei:'2'};
  for(const status of [429,503]){
    const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json({ballot:null},{status}));
    const result=await readBallotAnswer('a',new AbortController().signal);
    assert.equal(result.kind,'UNAVAILABLE');assert.equal(ballotAfterRead(previous,result),previous);
    assert.equal(ballotForSubmission(previous,result,[]),null);
    fetch.mock.restore();
  }
});

test('twenty readiness requests share one check; success lasts 15 seconds, failure expires after 5',async()=>{
  let now=0,calls=0,failed=false;
  const read=timedSharedRead(async()=>{calls++;if(failed) throw Error('unavailable');return 'ready';},15000,5000,()=>now);
  assert.deepEqual(await Promise.all(Array.from({length:20},()=>read())),Array(20).fill('ready'));
  assert.equal(calls,1);
  now=14999;assert.equal(await read(),'ready');assert.equal(calls,1);
  now=15000;failed=true;
  const checking=await Promise.allSettled(Array.from({length:20},()=>read()));assert.ok(checking.every(x=>x.status==='rejected'));assert.equal(calls,2);
  failed=false;now=19999;await assert.rejects(read());assert.equal(calls,2);
  now=20000;assert.equal(await read(),'ready');assert.equal(calls,3);
});

test('routes preserve access checks and private headers; offset rendering remains separate from claim cards',()=>{
  for(const panel of ['ballot','activity']){
    const route=source('src/app/api/invites/mine/'+panel+'/route.ts');
    assert.ok(route.indexOf('await requireWalletSession')<route.indexOf('await limitedRead'));
    assert.match(route,/limit: 30, windowSeconds: 60/);
  }
  const route=source('src/app/api/rewards/multilevel/claims/route.ts');
  assert.match(route,/all.error\?undefined:communityTotals\(all.data\)/);
  assert.match(route,/headers:ranksCacheHeaders\(query,ranks,totals,Date.now\(\),request.nextUrl.search.slice\(1\)\)/);
  assert.equal((route.match(/'Cache-Control':'private, no-store'/g)||[]).length,5);
  assert.match(route,/network==='mainnet'\?openOffset\(address\):'0'/);
  assert.match(source('src/lib/rewards/multilevelWalletApi.ts'),/export async function openOffset[\s\S]*?abortSignal\(AbortSignal.timeout\(8000\)\)/);
  const claims=source('src/components/MultilevelClaims.tsx');
  assert.match(claims,/busy=\{busy\} reload=\{reloadCards\}/);
  assert.match(claims,/owed.wallet===wallet&&owed.value!==null/);
  const home=source('src/components/HomeClient.tsx');
  assert.match(home,/<MultilevelClaims[^>]*key=\{wallet\}/);
  const own=source('src/lib/homeOwnPanels.ts');
  assert.match(own,/early\?\.wallet === wallet.toLowerCase\(\)/);
  const explorer=source('src/components/PublicNetworkExplorer.tsx');
  assert.match(explorer,/if \(!cached\) setPending\(target\)/);
  assert.match(explorer,/if \(background\) \{\s*const refreshed = await fetchPublicNetwork/);
  assert.match(explorer,/if \(code === 'FOCUS_NOT_FOUND'\) \{\s*cacheRef.current.delete\(target\)/);
  assert.match(source('src/app/api/health/route.ts'),/timedSharedRead\(async \(\) => \{[\s\S]*?\}, 15_000, 5_000\)/);
});

test('a read that never answers does not hold up the next one',async()=>{
  let now=0,calls=0;const answers=[];
  const shared=inFlightRead(()=>{calls++;return new Promise(done=>answers.push(done));},()=>now);
  const lost=shared('a');void shared('a');
  await Promise.resolve();assert.equal(calls,1);
  now=5000;
  const second=shared('a');await Promise.resolve();assert.equal(calls,2);
  // The late first answer must not end the sharing of the second read.
  answers[0]('late');assert.equal(await lost,'late');
  const joined=shared('a');await Promise.resolve();assert.equal(calls,2);
  answers[1]('fresh');assert.deepEqual(await Promise.all([second,joined]),['fresh','fresh']);

  calls=0;now=0;
  const health=timedSharedRead(()=>{calls++;return calls===1?new Promise(()=>{}):Promise.resolve('ready');},15000,5000,()=>now);
  void health();now=5000;
  assert.equal(await health(),'ready');assert.equal(calls,2);
});
