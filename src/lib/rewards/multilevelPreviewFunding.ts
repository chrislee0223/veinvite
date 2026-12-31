import 'server-only';
import {id} from 'ethers';
import {ThorClient} from '@vechain/sdk-network';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {getVeBetterNetworkConfig} from '@/lib/vebetter/network';
import {readVeBetterRoundWindow} from '@/lib/vebetter/entryEligibility';
import {createTransactionIndexResolver} from '@/lib/vebetter/eventOrder';
import {loadCanonicalRewardTransactionEvidence} from './transactionVerificationLegacy';
import {readVeInviteRewardPoolStatus,VEINVITE_APP_ID} from './onchainPool';
import {ledgerWorkerEnabled} from './multilevelPreviewConfig';
import {previewV2Network} from './multilevelPreviewDemand';
import {poolAlert} from './multilevelPoolWait';
import {LEDGER_NODES,allocationPools,classifyPool,type FundingSignal} from './multilevelPoolEvidence';

const signatures={
  claim:id('AllocationRewardsClaimed(bytes32,uint256,uint256,address,address,uint256,uint256,uint256)'),
  deposit:id('NewDeposit(uint256,bytes32,address)'),
  move:id('RewardsPoolBalanceUpdated(bytes32,uint256,uint256,uint256)'),
  increase:id('increaseRewardsPoolBalance(bytes32,uint256)').slice(0,10),
};
type Job={round:number;opens:string;closes:string;lease:string;recovery?:boolean;approvedReference?:string|null};
type Raw={address?:string;topics?:string[];meta?:{txID?:string;blockNumber?:number;clauseIndex?:number}};
const messages={
  POOL_ALLOCATION_PENDING:'투표 할당 내역 확인 중',
  POOL_TRANSFER_REQUIRED:'할당금 확인 완료 · 보상 풀 이체 내역을 확인해 주세요. 이미 이체했다면 다시 보내지 마세요.',
  POOL_PROCESSING:'보상 풀 확인 및 정산 중',
  POOL_READ_FAILED:'보상 풀 조회 실패 · 자동 재확인 중',
  POOL_REVIEW:'입금 또는 정산 기록 불일치 · 추가 이체 전 점검 필요',
  POOL_DELAY_5M:'보상 풀 이체 후 5분 경과 · 확정 대기 중',
  POOL_URGENT_10M:'보상 풀 이체 후 10분 경과 · 확정 대기 중',
  POOL_READY:'이번 라운드 보상 풀 확정',
} as const;

async function readFunding(job:Job,network:keyof typeof allocationPools):Promise<FundingSignal>{
  const config=getVeBetterNetworkConfig();
  if(config.network!==network||config.nodeUrl!==LEDGER_NODES[network]||
     process.env.VEBETTER_ALLOW_NODE_OVERRIDE==='true'||process.env.VEBETTER_ALLOW_CONTRACT_OVERRIDE==='true')
    return {phase:'REVIEW'};
  const allocation=allocationPools[network],pool=config.x2EarnRewardsPoolAddress.toLowerCase();
  const window=await readVeBetterRoundWindow({roundId:job.round});
  if(window.network!==network||window.roundId!==job.round||
    (job.recovery?window.currentRoundId<=job.round||window.status!=='COMPLETED'||window.roundEndAtEstimated:window.currentRoundId!==job.round)||
    window.status==='UPCOMING'||Date.parse(window.roundStartAt)!==Date.parse(job.opens)||
    window.bestBlock<window.voteStartBlock) return {phase:'REVIEW'};
  const thor=ThorClient.at(config.nodeUrl);
  const orderOf=createTransactionIndexResolver(thor);
  const start=window.voteStartBlock,end=job.recovery?window.voteEndBlock:window.bestBlock;
  if(job.recovery){
    // Recovery must cover the whole earned round, not an unfinished prefix.
    const finalized=await thor.blocks.getFinalBlockCompressed();
    if(!finalized||!Number.isSafeInteger(finalized.number)||finalized.number<end) return {phase:'READ_FAILED'};
  }
  const fetchEvents=async(address:string,topic0:string)=>{
    const events=await thor.logs.filterRawEventLogs({
      range:{unit:'block',from:start,to:end},order:'asc',options:{offset:0,limit:3},
      criteriaSet:[{address,topic0,topic1:VEINVITE_APP_ID}],
    }) as Raw[];
    if(!Array.isArray(events)||events.length>=3) throw Error('POOL_LOG_REVIEW');
    return Promise.all(events.map(async e=>{
      const tx=e.meta?.txID?.toLowerCase(),index=e.meta?.clauseIndex;
      if(!tx||!/^0x[0-9a-f]{64}$/.test(tx)||typeof index!=='number'||!Number.isSafeInteger(index)||index<0||
        e.address?.toLowerCase()!==address||e.topics?.[0]?.toLowerCase()!==topic0||
        e.topics?.[1]?.toLowerCase()!==VEINVITE_APP_ID) throw Error('POOL_LOG_MISMATCH');
      const receipt=await loadCanonicalRewardTransactionEvidence(tx);
      if(receipt.txId!==tx||receipt.blockNumber!==e.meta?.blockNumber) throw Error('POOL_BLOCK_MISMATCH');
      const order=await orderOf(receipt.blockNumber,tx);
      return {receipt,index,order};
    }));
  };
  const approvedMove=async()=>{
    const match=job.approvedReference?.match(/^(0x[0-9a-f]{64}):([0-9]{1,5})$/);
    if(!job.recovery||!match) throw Error('POOL_APPROVAL_INVALID');
    const receipt=await loadCanonicalRewardTransactionEvidence(match[1]);
    if(receipt.txId!==match[1]) throw Error('POOL_BLOCK_MISMATCH');
    return [{receipt,index:Number(match[2]),order:await orderOf(receipt.blockNumber,match[1])}];
  };
  const [claims,moves]=await Promise.all([fetchEvents(allocation,signatures.claim),
    job.approvedReference?approvedMove():fetchEvents(pool,signatures.move)]);
  if(claims.length!==1||moves.length>1) return {phase:job.recovery||claims.length||moves.length?'REVIEW':'ALLOCATION_PENDING'};
  const status=await readVeInviteRewardPoolStatus();
  if(status.network!==network||status.x2EarnRewardsPoolAddress.toLowerCase()!==pool||
    status.appId.toLowerCase()!==VEINVITE_APP_ID||status.teamAllocationPercentage!=='20'||status.distributionPaused)
    return {phase:'REVIEW'};
  return classifyPool({app:VEINVITE_APP_ID,pool,allocation,admin:status.appAdmin.toLowerCase(),round:job.round,
    start,end,opens:Date.parse(job.opens),closes:Date.parse(job.closes),balance:status.effectiveRewardPoolWei,
    available:status.availableFundsWei,enabled:status.rewardsPoolEnabled,signatures,
    recovery:job.recovery,approvedReference:job.approvedReference??undefined},claims,moves);
}

async function timedRead(job:Job,network:keyof typeof allocationPools):Promise<FundingSignal>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    // The bounded reader has no write capability. A late response cannot publish a pool.
    return await Promise.race([readFunding(job,network),new Promise<FundingSignal>(resolve=>{
      timer=setTimeout(()=>resolve({phase:'READ_FAILED'}),20000);
    })]);
  } catch {return {phase:'READ_FAILED'}} finally {clearTimeout(timer)}
}

export async function advancePreviewFunding(){
  const network=previewV2Network();
  if(!network||!ledgerWorkerEnabled('POOL')) return {phase:'DISABLED'};
  const {data:job,error}=await supabaseAdmin.rpc('multilevel_preview_take_pool_v2',{p_network:network});
  if(error||!job) throw Error('POOL_CHECK_UNAVAILABLE');
  if(['READY','BUSY','WINDOW_REQUIRED'].includes(job.phase)) return {phase:String(job.phase),closes:job.closes};
  if(job.phase!=='SCAN'||!job.lease||!Number.isSafeInteger(job.round)) throw Error('INVALID_POOL_CHECK');
  const result=await timedRead(job,network);
  const {data:state,error:finishError}=await supabaseAdmin.rpc('multilevel_preview_finish_pool_v2',{
    p_network:network,p_round:job.round,p_lease:job.lease,p_phase:result.phase,p_at:result.at??null,
    p_reference:result.reference??null,p_amount:result.amount??null,p_balance:result.balance??null,
  });
  if(finishError||!state?.phase) throw Error('POOL_CHECK_FAILED');
  const code=state.notice as keyof typeof messages;
  if(code&&Object.hasOwn(messages,code)){
    const log=['POOL_READY','POOL_PROCESSING','POOL_ALLOCATION_PENDING','POOL_DELAY_5M','POOL_URGENT_10M'].includes(code)?console.info:console.warn;
    log('VeInvite preview funding',job.round,code,messages[code]);
  }
  const alert=poolAlert(code,String(state.phase),result.at,Date.now());
  if(alert){
    const {notifyOperator}=await import('@/lib/monitoring/operatorAlert');
    await notifyOperator([alert]);
  }
  return {phase:String(state.phase),round:job.round,closes:state.closes,level:state.level??0,notice:code??null};
}
