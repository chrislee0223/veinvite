import {isShareLink,shareLink} from './multilevelSharePolicy.ts';
type Due = {opened:string;offers:{token:string;post:string|null}[]};
type Timeline = {status:string;completeWindow?:boolean;truncated?:boolean;posts:{id?:string;author_id?:string;created_at?:string;
  entities?:{urls?:{expanded_url?:string}[]}}[]};

export async function scanShares(due:Due,author:string,key:string,
  read:()=>Promise<Timeline>,verify:(token:string,id:string)=>Promise<string>,
  absent?:(token:string)=>Promise<string>,searched?:(tokens:string[])=>Promise<unknown>) {
  const opened=Date.parse(due.opened);
  if(!Number.isFinite(opened)||!author||!key||due.offers.length>3) throw Error('INVALID_SHARE_BATCH');
  let pending=false;
  for(const offer of due.offers) {
    if(offer.post&&!['VERIFIED','RETURNED'].includes(await verify(offer.token,offer.post))) pending=true;
  }
  const missing=due.offers.filter(o=>!o.post);
  if(missing.length) {
    const timeline=await read();
    if(timeline.status!=='READY') return timeline.status;
    const empty:string[]=[];
    for(const offer of missing) {
      const link=shareLink(key,offer.token);
      const matches=timeline.posts.filter(p=>{
        const time=Date.parse(p.created_at??'');
        return p.author_id===author && p.id && /^\d{1,32}$/.test(p.id)
          && time>=opened && time<=opened+86400000
          && p.entities?.urls?.some(u=>isShareLink(u.expanded_url,link));
      });
      let accepted=false;
      const invalid=new Set<string>();
      for(const match of matches){
        if(!match.id||invalid.has(match.id)) continue;
        const result=await verify(offer.token,match.id);
        if(result==='INVALID_POST') {invalid.add(match.id);continue;}
        accepted=['HOLDING','VERIFIED','RETURNED'].includes(result);
        break;
      }
      // Only definitive results can remove a candidate, including another representation of that same post.
      const possible=timeline.posts.some(post=>!(post.id&&invalid.has(post.id))&&post.entities?.urls?.some(url=>
        url.expanded_url?.toLowerCase().includes(offer.token.toLowerCase())));
      const noMatch=matches.every(match=>!!match.id&&invalid.has(match.id))&&!possible;
      if(noMatch) empty.push(offer.token);
      if(noMatch&&timeline.completeWindow===true&&timeline.truncated===false&&absent&&
        Date.now()>=opened+25*3600000) {
        accepted=await absent(offer.token)==='RETURNED';
      }
      if(!accepted) pending=true;
    }
    // While posting is open, an incomplete page may hide the share, so that search does not count.
    if(empty.length&&searched&&(timeline.truncated===false||Date.now()>=opened+86400000)) await searched(empty);
  }
  return pending?'PENDING':'CHECKED';
}
