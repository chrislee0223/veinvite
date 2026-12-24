// No transfer or signer in this orchestration. Health must still run on worker failure.
export async function runPreviewCycle(work:{
 round:()=>Promise<{state:string}>;
 facts:()=>Promise<string>;
 shares:()=>Promise<string>;
 health:()=>Promise<Record<string,unknown>>;
}) {
 const alarms=new Set<string>();
 try {
   if((await work.round()).state!=='OPEN') alarms.add('ROUND_NOT_OPEN');
 } catch { alarms.add('ROUND_FAILED'); }
 // A missing round window is already reported by the round step.
 try {
   if(!['CURRENT','REFRESHED','BUSY','WINDOW_REQUIRED'].includes(await work.facts())) alarms.add('FACTS_DELAY');
 } catch { alarms.add('FACTS_DELAY'); }
 try {
   const state=await work.shares();
   if(!['CHECKED','IDLE','PENDING','COOLDOWN'].includes(state)){
     alarms.add(['DISABLED','BUDGET_LIMIT','LINK_REQUIRED'].includes(state)?'X_'+state:'X_UNAVAILABLE');
   }
 } catch { alarms.add('X_UNAVAILABLE'); }
 try {
   const health=await work.health();
   if(health.funded!==true) alarms.add('FUNDING_UNVERIFIED');
   if(health.opened!==true) alarms.add('ROUND_NOT_OPEN');
   for(const [key,code] of [['stalePayments','PAYMENT_DELAY'],['staleShares','X_REVIEW'],['expiredClaims','EXPIRY_DELAY']]){
     const n=health[key];
     if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0) alarms.add('HEALTH_UNAVAILABLE');
     else if(n>0) alarms.add(code);
   }
 } catch { alarms.add('HEALTH_UNAVAILABLE'); }
 return {ok:alarms.size===0,alarms:[...alarms]};
}
