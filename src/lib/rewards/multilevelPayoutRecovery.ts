// Recovery evidence is deliberately stricter than the ordinary receipt reader.
// A missing/error response from an SDK is not evidence of absence.
type RecordValue = Record<string, unknown>;
const hash = /^0x[0-9a-f]{64}$/;
function record(value: unknown): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Incomplete chain evidence');
  return value as RecordValue;
}
function height(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 0xffffffff)
    throw Error('Invalid chain height');
  return value;
}
function block(value: unknown) {
  const b = record(value);
  const number = height(b.number);
  if (typeof b.id !== 'string' || !hash.test(b.id) || parseInt(b.id.slice(2, 10), 16) !== number ||
      b.isTrunk !== true || typeof b.timestamp !== 'number' || !Number.isSafeInteger(b.timestamp))
    throw Error('Noncanonical block evidence');
  return {id:b.id, number, timestamp:b.timestamp};
}
export function transactionExpiry(body: {blockRef: string; expiration: number}) {
  if (!/^0x[0-9a-f]{16}$/i.test(body.blockRef)) throw Error('Invalid signed block reference');
  return height(parseInt(body.blockRef.slice(2,10),16)+height(body.expiration));
}
export function maximumPayoutFee(body:{gas:string|number;maxFeePerGas?:string|number}) {
  if (body.maxFeePerGas === undefined) throw Error('No bounded transaction fee');
  if ([body.gas,body.maxFeePerGas].some(value=>typeof value==='number'&&!Number.isSafeInteger(value)))
    throw Error('Inexact transaction fee');
  const gas=BigInt(body.gas), price=BigInt(body.maxFeePerGas);
  if (gas<=0n || price<=0n) throw Error('Invalid transaction fee');
  return gas*price;
}
export type RecoveryEvidence =
  | {kind:'WAIT'}
  | {kind:'SUCCESS'}
  | {kind:'EXPIRED'|'REVERTED'; finalized:number; boundary:number};

export async function readPayoutRecoveryEvidence(node:string,tx:string,expiry:number,
  read:typeof fetch=fetch,now=Date.now()):Promise<RecoveryEvidence> {
  if (!hash.test(tx)) return {kind:'WAIT'};
  const get=async(path:string)=>{
    const response=await read(node.replace(/\/$/,'')+path,{
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000),
    });
    if (response.status!==200) throw Error('Chain read refused');
    return await response.json() as unknown;
  };
  const fresh=(b:ReturnType<typeof block>)=>b.timestamp*1000>=now-120_000&&b.timestamp*1000<=now+30_000;
  try {
    const [best,finalized]=await Promise.all([get('/blocks/best').then(block),get('/blocks/finalized').then(block)]);
    if (!fresh(best)||finalized.number>best.number||finalized.timestamp>best.timestamp) return {kind:'WAIT'};
    const [ft,fr,bt,br]=await Promise.all([finalized.id,best.id].flatMap(head=>[
      get('/transactions/'+tx+'?head='+head),get('/transactions/'+tx+'/receipt?head='+head),
    ]));
    // A success at either head is enough to forbid replacing a prior attempt; it is not a receipt authority.
    for (const receipt of [fr,br]) {
      if (receipt!==null) {
        const r=record(receipt), m=record(r.meta);
        if (m.txID===tx && r.reverted===false) return {kind:'SUCCESS'};
      }
    }
    const [canonicalFinal,canonicalBest,latest]=await Promise.all([
      get('/blocks/'+finalized.number).then(block),get('/blocks/'+best.number).then(block),get('/blocks/best').then(block),
    ]);
    if (canonicalFinal.id!==finalized.id||canonicalBest.id!==best.id||!fresh(latest)||latest.number<best.number)
      return {kind:'WAIT'};
    if (ft===null&&fr===null&&bt===null&&br===null&&finalized.number>expiry)
      return {kind:'EXPIRED',finalized:finalized.number,boundary:expiry};
    if (ft!==null&&fr!==null&&bt!==null&&br!==null) {
      const t=record(ft), b=record(bt), r=record(fr), s=record(br);
      const rm=record(r.meta), sm=record(s.meta), tm=record(t.meta), bm=record(b.meta);
      const n=height(rm.blockNumber);
      if (t.id===tx&&b.id===tx&&rm.txID===tx&&sm.txID===tx&&r.reverted===true&&s.reverted===true&&
          typeof rm.blockID==='string'&&rm.blockID===sm.blockID&&rm.blockID===tm.blockID&&rm.blockID===bm.blockID&&
          n<=finalized.number&&n===sm.blockNumber&&n===tm.blockNumber&&n===bm.blockNumber) {
        const canonical=block(await get('/blocks/'+n));
        if(canonical.id===rm.blockID) return {kind:'REVERTED',finalized:finalized.number,boundary:n};
      }
    }
  } catch { /* Ambiguous or unavailable evidence is never authority to replace a transaction. */ }
  return {kind:'WAIT'};
}
