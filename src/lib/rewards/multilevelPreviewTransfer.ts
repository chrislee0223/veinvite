import 'server-only';
import {createHash} from 'node:crypto';
import {Address, Hex, Transaction} from '@vechain/sdk-core';
import {ThorClient} from '@vechain/sdk-network';
import {Interface} from 'ethers';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {getVeBetterNetworkConfig} from '@/lib/vebetter/network';
import {VEINVITE_APP_ID, readVeInviteRewardPoolStatus} from './onchainPool';
import {PAYOUT_MANIFEST_VERSION_V3, type PayoutManifest} from './payoutManifest';
import {previewClaimNetwork} from './multilevelPreviewConfig';
import {RewardTransactionVerificationError, verifyFinalizedRewardTransactionOnChain} from './transactionVerification';

type Transfer = {
  component:'BASE'|'X';
  outstanding:string;
  key:string; round:number; wallet:string; amount:string; created:string;
  state:'READY'|'SUBMITTED'; tx:string|null; raw:string|null; operator:string|null;
  hash:string|null; checkpoint:number|null;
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

export async function advanceTestnetClaim() {
  const network=previewClaimNetwork();
  // A sandbox label alone is insufficient when the node or contracts can be replaced.
  if(!network || process.env.VEBETTER_ALLOW_NODE_OVERRIDE==='true' ||
      process.env.VEBETTER_ALLOW_CONTRACT_OVERRIDE==='true') return 'DISABLED';
  const config=getVeBetterNetworkConfig();
  if (config.network!==network || config.nodeUrl!=='https://testnet.vechain.org' ||
      process.env.VEINVITE_MULTILEVEL_TESTNET_TRANSFERS_ENABLED!=='true') return 'DISABLED';
  const grouped=process.env.VEINVITE_PREVIEW_WALLET_ROUNDS_V2==='true';
  if(grouped){
    // Same chain, different contracts and ledgers. Never infer approval from the node URL.
    const target=process.env.VEINVITE_GROUPED_TRANSFER_TARGET??'testnet';
    if(process.env.VEINVITE_TESTNET_GROUPED_TRANSFERS_ENABLED!=='true'||target!==network) return 'DISABLED';
  }
  const item=await rpc(grouped?'multilevel_preview_next_transfer_v2':'multilevel_preview_next_transfer_v1',{p_network:network}) as Transfer|null;
  if (!item) return 'IDLE';
  if (!Number.isSafeInteger(item.round)||item.round<1||!item.key||
      !/^0x[0-9a-f]{40}$/.test(item.wallet)||/^0x0{40}$/.test(item.wallet)||
      typeof item.amount!=='string'||!/^[1-9][0-9]{0,77}$/.test(item.amount)||
      typeof item.outstanding!=='string'||!Number.isFinite(Date.parse(item.created))||
      !['BASE','X'].includes(item.component) || !/^[1-9][0-9]*$/.test(item.outstanding) ||
      BigInt(item.outstanding)<BigInt(item.amount)) throw new Error('Invalid outstanding claims');
  const pool=config.x2EarnRewardsPoolAddress.toLowerCase();
  const manifest=manifestFor(item,network,pool);
  const thor=ThorClient.at(config.nodeUrl);
  if (item.state==='READY') {
    const configured=process.env.VEINVITE_MULTILEVEL_TESTNET_SIGNER_ADDRESS?.toLowerCase();
    const secret=process.env.VEINVITE_MULTILEVEL_TESTNET_SIGNER_KEY;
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
    const bytes=Hex.of(secret).bytes;
    try {
      if (Address.ofPrivateKey(bytes).toString().toLowerCase()!==configured) return 'SIGNER_MISMATCH';
      const signed=Transaction.of(body).sign(bytes);
      return await rpc(grouped?'multilevel_preview_journal_transfer_v2':'multilevel_preview_journal_transfer_v1',{
        p_network:network,p_key:item.key,p_hash:manifest.manifestHash,p_checkpoint:best.number,
        p_tx:signed.id.toString().toLowerCase(),p_raw:Hex.of(signed.encoded).toString().toLowerCase(),p_operator:configured,
      });
    } finally {bytes.fill(0);}
  }
  if (item.state!=='SUBMITTED' || !item.tx || !item.raw || !item.operator || !item.checkpoint ||
      manifest.manifestHash!==item.hash) throw new Error('Incomplete testnet submission');
  const signed=Transaction.decode(Hex.of(item.raw).bytes,true);
  if (signed.id.toString().toLowerCase()!==item.tx) throw new Error('Testnet journal mismatch');
  try {
    const receipt=await verifyFinalizedRewardTransactionOnChain({
      txId:item.tx,operatorWallet:item.operator,manifest,manifestCreatedAt:item.created,
    });
    return await rpc(grouped?'multilevel_preview_confirm_transfer_v2':'multilevel_preview_confirm_transfer_v1',{
      p_network:network,p_key:item.key,p_tx:receipt.txId,p_operator:receipt.txOrigin,
      p_amount:receipt.totalAmountWei,p_wallet:item.wallet,p_hash:item.hash,p_block:receipt.blockNumber,
      p_finalized:receipt.finalizedHeadNumber,p_timestamp:receipt.blockTimestamp,
    });
  } catch (error) {
    if (!(error instanceof RewardTransactionVerificationError)) throw error;
    if (error.code==='TX_RECEIPT_NOT_FOUND' || error.code==='TX_NOT_FINALIZED') return 'WAITING_FINALITY';
    if (error.code!=='TX_NOT_FOUND') throw error;
    // Reconcile already-finalized receipts even after rotation, but never broadcast
    // an unsigned-off old journal entry under a different configured operator.
    if (process.env.VEINVITE_MULTILEVEL_TESTNET_SIGNER_ADDRESS?.toLowerCase()!==item.operator)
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
