export type ConnectionlessShareMode = 'off'|'paste'|'search';

export function connectionlessShareMode(value: string|undefined): ConnectionlessShareMode {
  return value==='paste'||value==='search'?value:'off';
}

export type ConnectionlessState = {
  token:string; author:string|null; submitted:string|null; candidate:string|null; rejected:boolean;
  mode:Exclude<ConnectionlessShareMode,'off'>|null; checked:boolean;
};

export type TokenSearchRead = {status:'READY';ids:string[]} | {status:'RETRY'};

// A partial or structurally incomplete response cannot prove an empty search,
// or that the earliest matching post was returned.
export function parseTokenSearch(body:unknown):TokenSearchRead {
  if(!body||typeof body!=='object'||Array.isArray(body)) return {status:'RETRY'};
  const value=body as {errors?:unknown;data?:unknown;meta?:{result_count?:number;next_token?:unknown}};
  if(value.errors!==undefined||value.meta?.next_token!==undefined||
    !Number.isInteger(value.meta?.result_count)||value.meta!.result_count!<0||value.meta!.result_count!>10||
    (value.data!==undefined&&!Array.isArray(value.data))) return {status:'RETRY'};
  const posts=(value.data??[]) as {id?:unknown;created_at?:unknown}[];
  if(posts.length!==value.meta!.result_count||
    posts.some(p=>!p||typeof p.id!=='string'||!/^\d{1,32}$/.test(p.id)||
      typeof p.created_at!=='string'||!Number.isFinite(Date.parse(p.created_at)))) return {status:'RETRY'};
  const ordered=posts.sort((a,b)=>Date.parse(a.created_at as string)-Date.parse(b.created_at as string)||
    (BigInt(a.id as string)<BigInt(b.id as string)?-1:BigInt(a.id as string)>BigInt(b.id as string)?1:0));
  return {status:'READY',ids:[...new Set(ordered.map(p=>p.id as string))]};
}

export async function scanConnectionlessOffer(
  mode:Exclude<ConnectionlessShareMode,'off'>,
  token:string,opened:string,registered:string|null,submitted:string|null,
  read:()=>Promise<TokenSearchRead>,verify:(token:string,id:string)=>Promise<string>,
  empty:()=>Promise<string>,searched:()=>Promise<boolean>,now=Date.now(),candidate:string|null=null,
) {
  if(registered) return verify(token,registered);
  const rejected=new Set<string>();
  for(const id of [submitted,candidate]){
    if(!id||rejected.has(id)) continue;
    const state=await verify(token,id);
    if(state!=='INVALID_POST') return state;
    rejected.add(id);
  }
  if(mode==='paste') return now>=Date.parse(opened)+25*3600000?empty():'PENDING';
  const result=await read();
  if(result.status!=='READY') return 'RETRY';
  for(const id of result.ids) {
    if(rejected.has(id)) continue;
    const state=await verify(token,id);
    if(state!=='INVALID_POST') return state;
  }
  if(!await searched()) return 'RETRY';
  return now>=Date.parse(opened)+25*3600000?empty():'PENDING';
}
