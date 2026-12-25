import 'server-only';
import {ABIEvent} from '@vechain/sdk-core';
import {ThorClient} from '@vechain/sdk-network';
import {supabaseAdmin} from '@/lib/supabaseServer';
import {readVeBetterRoundWindow} from '@/lib/vebetter/entryEligibility';
import {getVeBetterNetworkConfig} from '@/lib/vebetter/network';
import {parseMultilevelRewardLog, parseMultilevelVoteLog, type MultilevelRawThorLog} from './multilevelChainLogProof';
import {previewV2Network} from './multilevelPreviewDemand';
import {VEINVITE_APP_ID} from './onchainPool';

const rewardEvent = new ABIEvent(
  'event RewardDistributed(uint256 amount, bytes32 indexed appId, address indexed receiver, string proof, address indexed distributor)',
);
const voteEvent = new ABIEvent(
  'event AllocationVoteCast(address indexed voter, uint256 indexed roundId, bytes32[] appsIds, uint256[] voteWeights)',
);
// VeChain nodes refuse more than 10 conditions in one log query.
const WALLETS_PER_QUERY = 10;
const REWARD_LOGS = 250;
const PARALLEL = 5;

type Due = {round: number; firstBlock: number; wallets: string[]};

/**
 * Who has voted and used a rewarded dApp so far in the running round. Display only:
 * settlement reads the finished round again, wallet by wallet, and never uses this.
 */
export async function advanceLiveActivity() {
  const network = previewV2Network();
  if (!network) return 'DISABLED';
  const {data, error} = await supabaseAdmin.rpc('multilevel_preview_live_due_v2', {p_network: network});
  if (error) throw new Error('LIVE_REVIEW');
  const due = data as Due | null;
  if (!due?.wallets.length) return 'CURRENT';
  const window = await readVeBetterRoundWindow({roundId: due.round});
  if (window.network !== network) throw new Error('ROUND_NETWORK_MISMATCH');
  const from = Math.max(window.voteStartBlock, due.firstBlock);
  const to = Math.min(window.voteEndBlock, window.bestBlock);
  if (window.status === 'UPCOMING' || to < from) return 'CURRENT';

  const config = getVeBetterNetworkConfig();
  const thor = ThorClient.at(config.nodeUrl);
  const read = async (address: string, topics: (string | undefined)[][], limit: number) => {
    const logs = await thor.logs.filterRawEventLogs({
      range: {unit: 'block', from, to}, options: {offset: 0, limit}, order: 'desc',
      criteriaSet: topics.map(([topic0, topic1, topic2]) => ({address, topic0, topic1, topic2})),
    });
    if (!Array.isArray(logs)) throw new Error('LIVE_LOG_FORMAT');
    return logs as MultilevelRawThorLog[];
  };
  const topicsOf = (encoded: unknown[]) => encoded.map(topic => typeof topic === 'string' ? topic : undefined);
  const context = (wallet: string, event: ABIEvent) => ({
    expectedTopic0: event.signatureHash, wallet, roundId: due.round,
    startBlock: from, endBlock: to, excludedAppId: VEINVITE_APP_ID,
  });

  const voters: string[] = [];
  for (let i = 0; i < due.wallets.length; i += WALLETS_PER_QUERY) {
    const group = due.wallets.slice(i, i + WALLETS_PER_QUERY);
    const logs = await read(config.xAllocationVotingAddress, group.map(wallet =>
      topicsOf(voteEvent.encodeFilterTopics([wallet, BigInt(due.round)]))), REWARD_LOGS);
    voters.push(...group.filter(wallet => logs.some(log => parseMultilevelVoteLog(log, context(wallet, voteEvent)))));
  }
  const active: string[] = [];
  for (let i = 0; i < voters.length; i += PARALLEL) {
    await Promise.all(voters.slice(i, i + PARALLEL).map(async wallet => {
      const logs = await read(config.x2EarnRewardsPoolAddress,
        [topicsOf(rewardEvent.encodeFilterTopics([null, wallet, null]))], REWARD_LOGS);
      if (logs.some(log => parseMultilevelRewardLog(log, context(wallet, rewardEvent)))) active.push(wallet);
    }));
  }
  const saved = await supabaseAdmin.rpc('multilevel_preview_live_result_v2', {
    p_network: network, p_round: due.round, p_checked: due.wallets, p_active: active,
  });
  if (saved.error) throw new Error('LIVE_REVIEW');
  return 'CHECKED';
}
