type Due = {opened:string;offers:{token:string;post:string|null}[]};
type Timeline = {status:string;posts:{id?:string;author_id?:string;created_at?:string;
  entities?:{urls?:{expanded_url?:string}[]}}[]};

export async function scanShares(due:Due,author:string,key:string,
  read:()=>Promise<Timeline>,verify:(token:string,id:string)=>Promise<string>) {
  const opened=Date.parse(due.opened);
  if(!Number.isFinite(opened)||!author||!key||due.offers.length>3) throw Error('INVALID_SHARE_BATCH');
  let pending=false;
  for(const offer of due.offers) {
    if(offer.post && await verify(offer.token,offer.post)!=='VERIFIED') pending=true;
  }
  const missing=due.offers.filter(o=>!o.post);
  if(missing.length) {
    const timeline=await read();
    if(timeline.status!=='READY') return timeline.status;
    for(const offer of missing) {
      const link='https://veinvite.vercel.app/s/'+encodeURIComponent(key)+'?xp='+offer.token;
      const match=timeline.posts.find(p=>{
        const time=Date.parse(p.created_at??'');
        return p.author_id===author && p.id && /^\d{1,32}$/.test(p.id)
          && time>=opened && time<=opened+86400000
          && p.entities?.urls?.some(u=>u.expanded_url===link);
      });
      if(!match?.id || !['VERIFIED','HOLDING'].includes(await verify(offer.token,match.id))) pending=true;
    }
  }
  return pending?'PENDING':'CHECKED';
}
