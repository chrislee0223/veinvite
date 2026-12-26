// One foreground process per isolated preview. Never follows redirects with a secret.
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

export async function watchPool(env,{request=fetch,wait=sleep,now=Date.now,report=console.error,signal}={}){
  const url=env.VEINVITE_POOL_PREVIEW_URL;
  if(env.VERCEL_ENV!=='preview'||env.VEINVITE_PREVIEW_POOL_WATCH_ENABLED!=='true'||
    !/^https:\/\/veinvite-[a-z0-9]{9}-veinvite\.vercel\.app$/.test(url)||
    !env.CRON_SECRET||!env.VERCEL_AUTOMATION_BYPASS_SECRET) throw Error('PREVIEW_WATCH_DISABLED');
  const endpoint=url+'/api/rewards/multilevel/rehearse-round?task=funding';
  const headers={authorization:'Bearer '+env.CRON_SECRET,
    'x-vercel-protection-bypass':env.VERCEL_AUTOMATION_BYPASS_SECRET};
  let last='';
  while(!signal?.aborted) {
    const start=now();
    let phase='UNREACHABLE',delay=30000;
    try {
      const timeout=AbortSignal.timeout(27000);
      const res=await request(endpoint,{method:'POST',headers,redirect:'error',cache:'no-store',
        signal:signal?AbortSignal.any([signal,timeout]):timeout});
      const {result}=await res.json();
      if([200,503].includes(res.status)&&['READY','BUSY','WINDOW_REQUIRED','DISABLED','ALLOCATION_PENDING',
        'TRANSFER_REQUIRED','CONFIRMING','SETTLING','READ_FAILED','REVIEW','STALE'].includes(result?.phase))
        phase=result.phase;
      const untilClose=Date.parse(result?.closes)-start;
      if(phase==='READY'&&untilClose>30000) delay=Math.min(untilClose,1800000);
    } catch { /* No error body, token or redirect destination in logs. */ }
    if(signal?.aborted) return;
    if(phase!==last&&['UNREACHABLE','DISABLED','WINDOW_REQUIRED','STALE'].includes(phase))
      report('VeInvite preview funding worker',phase);
    last=phase;
    await wait(Math.max(1000,delay-(now()-start)),undefined,{signal}).catch(e=>{
      if(!signal?.aborted) throw e;
    });
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const stop=new AbortController();
  for(const s of ['SIGINT','SIGTERM']) process.once(s,()=>stop.abort());
  await watchPool(process.env,{signal:stop.signal});
}
