/**
 * The last good answer of each reward panel, kept in memory while the app is open. A screen that is opened
 * again shows it at once and asks for a newer one quietly. Nothing is kept past the end of its round.
 */
import {RANKS_CACHE_SECONDS} from './ranksCacheHeaders.ts';
import {POOL_QUERY,takeEarlyPool} from '../homeStartupPrefetch.ts';

export type PoolState='READY'|'CHECKING'|'RETRY'|'DELAYED';
export type Panel={round:number;closes?:string;poolState?:PoolState;state?:PoolState};
type Kept={data:Panel;at:number;shared:boolean};
const KEEP_MS=1800000;
const FRESH_MS=20000;
const kept=new Map<string,Kept>();
const asked=new Map<string,Promise<Panel>>();

const poolStates=['CHECKING','READY','DELAYED','RETRY'];

function checked(query:string,data:Panel&{pool?:string|null;successes?:number;levels?:unknown[]}):Panel {
  const isPool=query==='panel=pool';
  const stats=query.startsWith('panel=stats&');
  const left=data.closes?Date.parse(data.closes)-Date.now():1800000;
  const state=isPool?data.state:data.poolState;
  if(!Number.isSafeInteger(data.round)||data.round<1||!(left>0)||
    ((isPool||stats)&&(!data.closes||!poolStates.includes(state??'')))||
    (stats&&(!Array.isArray(data.levels)||
      !data.levels.every(l=>l&&typeof l==='object'&&'depth' in l)))||
    (isPool&&(!Number.isSafeInteger(data.successes)||Number(data.successes)<0||
      (state==='READY'?(typeof data.pool!=='string'||!/^(0|[1-9]\d{0,77})$/.test(data.pool)):data.pool!==null))))
    throw Error('INVALID_PANEL');
  return data;
}

export const panelValid=(data:Panel)=>!data.closes||Date.parse(data.closes)>Date.now();

export function keptPanel(query:string):{data:Panel;fresh:boolean;freshFor:number;shared:boolean}|undefined {
  const entry=kept.get(query);
  if(!entry) return;
  const age=Date.now()-entry.at;
  if(!(age>=0&&age<KEEP_MS)||!panelValid(entry.data)) {kept.delete(query);return}
  const freshFor=Math.max(0,(query.startsWith('panel=ranks&')?RANKS_CACHE_SECONDS*1000:FRESH_MS)-age);
  return {data:entry.data,fresh:freshFor>0,freshFor,shared:entry.shared};
}

/** Two screens that ask for the same panel at the same time share one request. */
export function readPanel(query:string):Promise<Panel> {
  const running=asked.get(query);
  if(running) return running;
  const controller=new AbortController();
  let timeout:ReturnType<typeof setTimeout>|undefined;
  const early=query===POOL_QUERY?takeEarlyPool():null;
  const request=(async()=>{
    try {
      const ahead=await early;
      timeout=setTimeout(()=>controller.abort(),8000);
      const publicRanks=query.startsWith('panel=ranks&');
      const response=ahead??await fetch('/api/rewards/multilevel/claims?'+query,{cache:publicRanks?'default':'no-store',signal:controller.signal});
      if(!response.ok) throw Error('PANEL_UNAVAILABLE');
      const data=checked(query,await response.json());
      const age=publicRanks?Number(response.headers.get('age')??0):0;
      kept.set(query,{data,at:Date.now()-(Number.isFinite(age)&&age>=0?age*1000:0),
        shared:publicRanks&&(age>0||response.headers.get('x-vercel-cache')==='HIT')});
      return data;
    } finally {
      clearTimeout(timeout);
      asked.delete(query);
    }
  })();
  asked.set(query,request);
  return request;
}

/** A payment table read from the CDN is checked once more as its shared lifetime ends. */
export function paidRanksRecheck(query:string, entry:ReturnType<typeof keptPanel>, followingUp:boolean, warmed=false):number|null {
  return query.startsWith('panel=ranks&country=0&all=1&') && entry &&
    !followingUp && (warmed||entry.shared) ? Math.max(1,entry.freshFor) : null;
}

export const ranksQuery=(country:boolean,all:boolean,sort=country?'active':'total',page=0)=>
  'panel=ranks&country='+Number(country)+'&all='+Number(all)+'&sort='+sort+'&page='+page;
export const statsQuery=(wallet:string,root:string)=>
  'panel=stats&wallet='+encodeURIComponent(wallet)+'&root='+encodeURIComponent(root);

/** Asks ahead of the tap, so that the tab opens with its content. A failure is left to the screen itself. */
export function warmPanel(query:string):Promise<void> {
  if(keptPanel(query)?.fresh) return Promise.resolve();
  return readPanel(query).then(()=>undefined,()=>undefined);
}

// Home starts reading the pool before any script has arrived. Keeping that answer now lets the amount
// appear together with the screen instead of after it.
if(typeof window!=='undefined'&&window.__veinviteEarlyPool) void warmPanel(POOL_QUERY);
