import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {assertPreviewManifestCapacity,type MultilevelSettlementManifest} from './multilevelSettlementManifest.ts';

export function prepareSettlementUpload(manifest:MultilevelSettlementManifest) {
  try {
    assertPreviewManifestCapacity(manifest);
    return null;
  } catch (error) {
    if (!(error instanceof Error) ||
      !['MULTILEVEL_PREVIEW_ROW_LIMIT','MULTILEVEL_PREVIEW_BYTE_LIMIT'].includes(error.message)) throw error;
  }
  if (manifest.qualifiedEvents.length>10000 || manifest.entitlements.length>60000 ||
      manifest.generalReturnDetails.length>60010) throw new Error('MULTILEVEL_PREVIEW_BATCH_LIMIT');
  const raw=Buffer.from(JSON.stringify(manifest),'utf8');
  const size=384*1024;
  const count=Math.ceil(raw.length/size);
  if(count>96) throw new Error('MULTILEVEL_PREVIEW_BATCH_LIMIT');
  const digest=createHash('sha256').update(raw).digest('hex');
  return Array.from({length:count},(_,index)=>({
    p_digest:digest,p_count:count,p_index:index,
    p_chunk:raw.subarray(index*size,(index+1)*size).toString('base64'),
  }));
}
