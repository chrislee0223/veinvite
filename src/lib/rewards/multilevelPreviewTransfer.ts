import 'server-only';
import {createHash,randomUUID} from 'node:crypto';
import {Address, Hex, Transaction} from '@vechain/sdk-core';
import {ThorClient} from '@vechain/sdk-network';
import {Interface} from 'ethers';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {getVeBetterNetworkConfig} from '@/lib/vebetter/network';
import {VEINVITE_APP_ID, readVeInviteRewardPoolStatus} from './onchainPool';
import {PAYOUT_MANIFEST_VERSION_V3, type PayoutManifest} from './payoutManifest';
import {groupedClaims, previewClaimNetwork, type LedgerNetwork} from './multilevelPreviewConfig';
import {LEDGER_NODES} from './multilevelPoolEvidence';
import {maximumPayoutFee, readPayoutRecoveryEvidence, transactionExpiry} from './multilevelPayoutRecovery';
import {prepareRewardDistributorSecret} from './rewardDistributorSecret';
import {RewardTransactionVerificationError, verifyCanonicalRewardTransactionOnChain, verifyFinalizedRewardTransactionOnChain} from './transactionVerification';

type Transfer = {
  lease?:string;
  component:'BASE'|'X';
  outstanding:string;
  key:string; round:number; wallet:string; amount:string; created:string;
  state:'READY'|'SUBMITTED'; tx:string|null; raw:string|null; operator:string|null;
  hash:string|null; checkpoint:number|null;
  recovery?:number; priorAttempts?:{tx:string;raw:string;reason:'EXPIRED'|'REVERTED'}[];
};
const abi=new Interface(['function distributeRewardWithProof(bytes32,uint256,address,string[],string[],string[],uint256[],string)']);
function manifestFor(item:Transfer, network:string, pool:string):PayoutManifest {
  const prefix=item.component==='X'?'VeInvite five-level X claim ':'VeInvite five-level base claim ';
  const proof=prefix+createHash('sha256').update(network+':'+item.key).digest('hex');
  const description='VeInvite five-level referral reward.';
  const proofTypes=['text','link'];
  const proofValues=[proof,'https://veinvite.vercel.app'];
  const data=abi.encodeFunctionData('distributeRewardWithProof',[
    VEINVITE_APP_ID,item.amount,item.wallet,proofTypes,proofValues,[],[],description,
  ]).toLowerCase();
  return {
    version:PAYOUT_MANIFEST_VERSION_V3,network,roundId:String(item.round),appId:VEINVITE_APP_ID,
    x2EarnRewardsPoolAddress:pool,payoutCount:1,totalAmountWei:item.amount,
    manifestHash:createHash('sha256').update(JSON.stringify([network,pool,data])).digest('hex'),
    clauses:[{payoutId:item.key,inviteCode:item.key,recipientWallet:item.wallet,amountWei:item.amount,
      proof,proofTypes,proofValues,impactCodes:[],impactValues:[],description,to:pool,value:'0x0',data}],
  };
}

async function rpc(name:string,args:Record<string,unknown>) {
  const {data,error}=await supabaseAdmin.rpc(name,args);
  if (error) throw new Error('Testnet transfer ledger unavailable: '+error.code);
  return data;
}

function transferContext() {
  const network=previewClaimNetwork();
  // A sandbox label alone is insufficient when the node or contracts can be replaced.
  if(!network || process.env.VEBETTER_ALLOW_NODE_OVERRIDE==='true' ||
      process.env.VEBETTER_ALLOW_CONTRACT_OVERRIDE==='true') return null;
  const config=getVeBetterNetworkConfig();
  if (config.network!==network || config.nodeUrl!==LEDGER_NODES[network]) return null;
  // Live payments also stop with the switch that stops every other automatic reward.
  if (network==='mainnet') return process.env.VEINVITE_FIVE_LEVEL_TRANSFERS_ENABLED==='true' &&
    process.env.VEINVITE_AUTOMATIC_REWARDS_ENABLED?.trim().toLowerCase()==='true'?{network,config,grouped:true}:null;
  if (process.env.VEINVITE_MULTILEVEL_TESTNET_TRANSFERS_ENABLED!=='true') return null;
  const grouped=groupedClaims();
  if(grouped){
    // Same chain, different contracts and ledgers. Never infer approval from the node URL.
    const target=process.env.VEINVITE_GROUPED_TRANSFER_TARGET??'testnet';
    if(process.env.VEINVITE_TESTNET_GROUPED_TRANSFERS_ENABLED!=='true'||target!==network) return null;
  }
  return {network,config,grouped};
}

/** The live ledger pays from the distributor the live app already uses. Test keys are never read there. */
function signerAddress(network:LedgerNetwork) {
  return (network==='mainnet'?process.env.VEINVITE_REWARD_DISTRIBUTOR_ADDRESS
    :process.env.VEINVITE_MULTILEVEL_TESTNET_SIGNER_ADDRESS)?.trim().toLowerCase();
}

function signerSecret(network:LedgerNetwork) {
  if(network!=='mainnet') return process.env.VEINVITE_MULTILEVEL_TESTNET_SIGNER_KEY;
  prepareRewardDistributorSecret();
  const secret=process.env.VEINVITE_REWARD_DISTRIBUTOR_PRIVATE_KEY?.trim();
  return secret && !secret.startsWith('0x')?'0x'+secret:secret;
}

type Context=NonNullable<ReturnType<typeof transferContext>>;
type Lane='SEND'|'CHECK';
type Step={state:string;round:number};

async function checkDelay(network:string) {
  const result=await rpc('multilevel_preview_payment_watch_v2',{p_network:network});
  if(!Array.isArray(result?.raised)||!Array.isArray(result?.resolved)) throw new Error('ALARM_LEDGER_FAILED');
  const raised=result.raised.filter((code:unknown)=>code==='PAYMENT_DELAY'||code==='PAYOUT_RECOVERY_STOPPED');
  if(raised.length) {
    console.warn('VeInvite preview worker alerts',raised);
    const {notifyOperator}=await import('@/lib/monitoring/operatorAlert');
    await notifyOperator(raised);
  }
  if(result.resolved.includes('PAYMENT_DELAY')) console.info('VeInvite preview worker recovered',['PAYMENT_DELAY']);
  return 'IDLE';
}

/**
 * The first payouts go out two a minute, so a mistake can be stopped early. From this round on a claim is
 * sent as soon as it is asked for, and the scheduled pass clears whatever is left.
 */
export const FAST_FROM_ROUND=133;
const PASS_MS=40_000;
const PASS_ITEMS=20;

/** One of two parallel slots. It ends when nothing is due, on any problem, and after one slow-round payment. */
async function runSlot(lane:Lane,until:number,execution:string) {
  const states:string[]=[];
  for(let i=0;i<PASS_ITEMS&&Date.now()<until;i++) {
    let step:Step;
    try { step=await advanceOne(lane,execution); } catch { step={state:'TRANSFER_REVIEW_REQUIRED',round:0}; }
    states.push(step.state);
    if(step.state==='IDLE'||BLOCKED.includes(step.state)) break;
    // Checking moves no money, so it is never slowed. Otherwise waiting payments would hold up newer ones.
    if(lane==='SEND'&&step.round<FAST_FROM_ROUND) break;
  }
  return states;
}

/** Called after a claim was accepted. The scheduled pass repeats anything that does not finish here. */
export async function sendClaimNow(network:string,round:number,wallet:string,pause=()=>new Promise<void>(done=>setTimeout(done,12_000))) {
  const context=transferContext();
  if(round<FAST_FROM_ROUND||!context?.grouped||context.network!==network) return;
  try {
    const execution=randomUUID(),target={network,round,wallet};
    if((await advanceOne('SEND',execution,target)).state!=='WAITING_FINALITY') return;
    // One block later the payment is on the chain, and the wallet card and the ranking can show it.
    await pause();
    await advanceOne('CHECK',execution,target);
  } catch { console.warn('VeInvite claim left to the scheduled pass'); }
}

const BLOCKED=['PAYOUT_GAS_LOW','TRANSFER_REVIEW_REQUIRED','SIGNER_MISMATCH','POOL_UNAVAILABLE','SIGNER_UNAVAILABLE','DISABLED'];

// A bounded pass. Each slot commits independently even if another provider call stalls or fails.
export async function advanceTestnetTransfers() {
  const context=transferContext();
  if(!context) return 'DISABLED';
  if(!context.grouped) return advanceTestnetClaim();
  const until=Date.now()+PASS_MS,execution=randomUUID();
  const attempts=await Promise.allSettled([
    runSlot('SEND',until,execution),runSlot('SEND',until,execution),runSlot('CHECK',until,execution),runSlot('CHECK',until,execution),checkDelay(context.network),
  ]);
  const results=attempts.flatMap(a=>a.status==='fulfilled'?a.value:'TRANSFER_REVIEW_REQUIRED');
  for(const blocked of BLOCKED) {
    if(results.includes(blocked)) return blocked;
  }
  if(results.every(value=>value==='IDLE')) return 'IDLE';
  return results.includes('WAITING_FINALITY')?'WAITING_FINALITY':'PROCESSED';
}

export async function advanceTestnetClaim(lane:Lane='SEND') {
  return (await advanceOne(lane)).state;
}

type ClaimTarget={network:string;round:number;wallet:string};
async function advanceOne(lane:Lane,execution:string=randomUUID(),target?:ClaimTarget):Promise<Step> {
  const context=transferContext();
  if(!context) return {state:'DISABLED',round:0};
  const {grouped,network}=context;
  if(target&&(!grouped||network!==target.network)) return {state:'DISABLED',round:0};
  // Missing new RPC: leave this exact claim to the existing scheduler; never take another wallet's job.
  const item=(target
    ? await rpc('multilevel_preview_take_claim_transfer_v2',{p_network:network,p_lane:lane,p_round:target.round,p_wallet:target.wallet})
    : grouped
    ? await rpc('multilevel_preview_take_transfer_v2',{p_network:network,p_lane:lane})
    : await rpc('multilevel_preview_next_transfer_v1',{p_network:network})) as Transfer|null;
  if (!item) return {state:'IDLE',round:0};
  if(target&&(item.component!=='BASE'||item.wallet!==target.wallet||item.round!==target.round)) throw Error('Wrong claim transfer');
  if (!grouped) return {state:await processTransfer(item,context,execution),round:item.round};
  if (!item.lease || item.state!==(lane==='SEND'?'READY':'SUBMITTED')) throw new Error('Invalid transfer lease');
  try {
    return {state:await processTransfer(item,context,execution),round:item.round};
  } finally {
    // A receipt deletes its own work. If release fails, the lease still expires.
    await rpc('multilevel_preview_release_transfer_v2',{p_network:network,p_key:item.key,p_lease:item.lease});
  }
}

/** Lets the leaderboard show a paid reward before finality. Never settles, and never stops the payment check. */
async function recordSeenPayment(item:Transfer,network:string,manifest:PayoutManifest,onChain:boolean) {
  try {
    const seen=onChain?await verifyCanonicalRewardTransactionOnChain({
      txId:item.tx!,operatorWallet:item.operator!,manifest,manifestCreatedAt:item.created,
    }):null;
    await rpc('multilevel_preview_payment_seen_v2',{p_network:network,p_key:item.key,p_lease:item.lease,
      p_tx:item.tx,p_wallet:item.wallet,p_amount:item.amount,p_block:seen?.blockNumber??null});
  } catch {
    console.warn('VeInvite provisional payment not recorded');
  }
}

async function payoutAlert(code:'PAYOUT_GAS_LOW'|'PAYOUT_RECOVERY_STOPPED') {
  const {notifyOperator}=await import('@/lib/monitoring/operatorAlert');
  await notifyOperator([code]);
}

async function processTransfer(item:Transfer,context:Context,execution:string) {
  const {network,config,grouped}=context;
  if (!Number.isSafeInteger(item.round)||item.round<1||!item.key||
      !/^0x[0-9a-f]{40}$/.test(item.wallet)||/^0x0{40}$/.test(item.wallet)||
      typeof item.amount!=='string'||!/^[1-9][0-9]{0,77}$/.test(item.amount)||
      typeof item.outstanding!=='string'||!Number.isFinite(Date.parse(item.created))||
      !['BASE','X'].includes(item.component) || !/^[1-9][0-9]*$/.test(item.outstanding) ||
      BigInt(item.outstanding)<BigInt(item.amount)) throw new Error('Invalid outstanding claims');
  const pool=config.x2EarnRewardsPoolAddress.toLowerCase();
  const manifest=manifestFor(item,network,pool);
  const thor=ThorClient.at(config.nodeUrl);
  if (item.state==='READY') return signAndSend(item,context,manifest);
  if (item.state!=='SUBMITTED' || !item.tx || !item.raw || !item.operator || !item.checkpoint ||
      manifest.manifestHash!==item.hash) throw new Error('Incomplete testnet submission');
  const signed=Transaction.decode(Hex.of(item.raw).bytes,true);
  if (signed.id.toString().toLowerCase()!==item.tx) throw new Error('Testnet journal mismatch');
  // The old DB never advertises recovery. An incomplete deployment cannot authorize a replacement.
  const recovery=grouped&&item.recovery===1;
  if (recovery) {
    if (!Array.isArray(item.priorAttempts)) throw Error('Incomplete payout history');
    for (const prior of item.priorAttempts) {
      const previous=Transaction.decode(Hex.of(prior.raw).bytes,true);
      if (previous.id.toString().toLowerCase()!==prior.tx) throw Error('Payout history mismatch');
      const evidence=await readPayoutRecoveryEvidence(config.nodeUrl,prior.tx,transactionExpiry(previous.body));
      if (evidence.kind==='SUCCESS') {
        await rpc('multilevel_preview_payout_halt_v2',{p_network:network,p_key:item.key,p_lease:item.lease,p_tx:item.tx,p_prior:prior.tx});
        await payoutAlert('PAYOUT_RECOVERY_STOPPED');
        return 'TRANSFER_REVIEW_REQUIRED';
      }
      if (evidence.kind!==prior.reason) return 'WAITING_FINALITY';
    }
  }
  try {
    const receipt=await verifyFinalizedRewardTransactionOnChain({
      txId:item.tx,operatorWallet:item.operator,manifest,manifestCreatedAt:item.created,
    });
    const result=await rpc(grouped?'multilevel_preview_confirm_transfer_v2':'multilevel_preview_confirm_transfer_v1',{
      p_network:network,p_key:item.key,p_tx:receipt.txId,p_operator:receipt.txOrigin,
      p_amount:receipt.totalAmountWei,p_wallet:item.wallet,p_hash:item.hash,p_block:receipt.blockNumber,
      p_finalized:receipt.finalizedHeadNumber,p_timestamp:receipt.blockTimestamp,
    });
    if(grouped&&result!=='CONFIRMED'&&result!=='ALREADY_CONFIRMED') throw new Error('Receipt unavailable');
    return result;
  } catch (error) {
    if (!(error instanceof RewardTransactionVerificationError)) throw error;
    if (grouped && item.component==='BASE') await recordSeenPayment(item,network,manifest,error.code==='TX_NOT_FINALIZED');
    if (recovery&&['TX_NOT_FOUND','TX_RECEIPT_NOT_FOUND','TX_NOT_FINALIZED','TX_REVERTED'].includes(error.code)) {
      const expiry=transactionExpiry(signed.body);
      const proof=await readPayoutRecoveryEvidence(config.nodeUrl,item.tx,expiry);
      if (proof.kind==='REVERTED'||proof.kind==='EXPIRED') {
        const decision=await rpc('multilevel_preview_payout_observe_v2',{p_network:network,p_key:item.key,
          p_lease:item.lease,p_execution:execution,p_tx:item.tx,p_reason:proof.kind,p_finalized:proof.finalized,p_boundary:proof.boundary});
        if (decision==='HALTED') {
          await payoutAlert('PAYOUT_RECOVERY_STOPPED');
          return 'TRANSFER_REVIEW_REQUIRED';
        }
        if (decision==='READY') return signAndSend(item,context,manifest,true);
        return 'WAITING_FINALITY';
      }
      if (proof.kind==='SUCCESS'||error.code==='TX_REVERTED') return 'WAITING_FINALITY';
    }
    if (error.code==='TX_RECEIPT_NOT_FOUND' || error.code==='TX_NOT_FINALIZED') return 'WAITING_FINALITY';
    if (error.code!=='TX_NOT_FOUND') throw error;
    // An expired transaction cannot be included at the known best head. It still
    // needs the existing two finalized observations before it may be replaced.
    // A failed head read is not evidence: retain the original rebroadcast path.
    try {
      const best=await thor.blocks.getBestBlockCompressed();
      const now=Date.now();
      if(best&&Number.isSafeInteger(best.number)&&Number.isSafeInteger(best.timestamp)&&
         best.timestamp*1000>=now-120_000&&best.timestamp*1000<=now+30_000&&
         best.number>transactionExpiry(signed.body)) return 'WAITING_FINALITY';
    } catch {}

    // Reconcile already-finalized receipts even after rotation, but never broadcast
    // an unsigned-off old journal entry under a different configured operator.
    if (signerAddress(network)!==item.operator)
      return 'SIGNER_MISMATCH';
    const status=await readVeInviteRewardPoolStatus();
    if (status.network!==network || status.appId.toLowerCase()!==VEINVITE_APP_ID ||
        status.x2EarnRewardsPoolAddress.toLowerCase()!==pool || status.distributionPaused ||
        status.appAdmin.toLowerCase()===item.operator || !status.rewardDistributors.includes(item.operator) ||
        BigInt(status.effectiveRewardPoolWei)<BigInt(item.outstanding)) return 'POOL_UNAVAILABLE';
    const sent=await thor.transactions.sendTransaction(signed);
    if (String(sent.id).toLowerCase()!==item.tx) throw new Error('Testnet broadcast ID mismatch');
    return 'WAITING_FINALITY';
  }
}

async function signAndSend(item:Transfer,{network,config,grouped}:Context,manifest:PayoutManifest,retry=false) {
    const pool=config.x2EarnRewardsPoolAddress.toLowerCase();
    const thor=ThorClient.at(config.nodeUrl);
    const configured=signerAddress(network);
    const secret=signerSecret(network);
    if (!configured || !secret) return 'SIGNER_UNAVAILABLE';
    const status=await readVeInviteRewardPoolStatus();
    if (status.network!==network || status.appId.toLowerCase()!==VEINVITE_APP_ID ||
        status.x2EarnRewardsPoolAddress.toLowerCase()!==pool || status.distributionPaused ||
        status.appAdmin.toLowerCase()===configured || !status.rewardDistributors.includes(configured) ||
        BigInt(status.effectiveRewardPoolWei)<BigInt(item.outstanding)) return 'POOL_UNAVAILABLE';
    const clauses=manifest.clauses.map(({to,value,data})=>({to,value,data}));
    const [best,estimate]=await Promise.all([thor.blocks.getBestBlockCompressed(),thor.gas.estimateGas(clauses,configured)]);
    const gas=Number(estimate.totalGas);
    if (!best || !Number.isSafeInteger(best.number) || !Number.isSafeInteger(gas) ||
        gas<1 || !Number.isSafeInteger(Number(best.gasLimit)) || gas>Number(best.gasLimit)*0.8)
      throw new Error('Testnet gas or checkpoint unavailable');
    const body=await thor.transactions.buildTransactionBody(clauses,estimate.totalGas);
    // Only sign a transaction whose maximum fee is covered. Unknown fee bounds also stop safely.
    if (body.maxFeePerGas===undefined) {
      await payoutAlert('PAYOUT_GAS_LOW');
      return 'PAYOUT_GAS_LOW';
    }
    const account=await thor.accounts.getAccount(Address.of(configured));
    if (BigInt(account.energy)<maximumPayoutFee(body)) {
      await payoutAlert('PAYOUT_GAS_LOW');
      return 'PAYOUT_GAS_LOW';
    }
    const bytes=Hex.of(secret).bytes;
    const signed=(()=>{
      try {
        if (Address.ofPrivateKey(bytes).toString().toLowerCase()!==configured) return null;
        return Transaction.of(body).sign(bytes);
      } finally {bytes.fill(0);}
    })();
    if(!signed) return 'SIGNER_MISMATCH';
    const tx=signed.id.toString().toLowerCase();
    const args={
      p_network:network,p_key:item.key,p_hash:manifest.manifestHash,p_checkpoint:best.number,
      p_tx:tx,p_raw:Hex.of(signed.encoded).toString().toLowerCase(),p_operator:configured,
    };
    if(!grouped) return rpc('multilevel_preview_journal_transfer_v1',args);
    const committed=retry
      ? await rpc('multilevel_preview_payout_retry_v2',{...args,p_lease:item.lease,p_old:item.tx})
      : await rpc('multilevel_preview_commit_send_v2',{...args,p_lease:item.lease});
    if(committed!=='JOURNALED') throw new Error('Transfer lease lost');
    // A lost acknowledgement can only be recovered with the same journaled bytes.
    const sent=await thor.transactions.sendTransaction(signed);
    if (String(sent.id).toLowerCase()!==tx) throw new Error('Testnet broadcast ID mismatch');
    return 'WAITING_FINALITY';
  }

