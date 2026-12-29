import { ThorClient } from '@vechain/sdk-network';
import { NextRequest, NextResponse } from 'next/server';

import { isDedicatedQaHost, isQaStudioAccessAllowed } from '@/qa/access';
import { readAutoVote } from '@/lib/vebetter/autoVote';
import { readBallot, readRoundApps } from '@/lib/vebetter/ballot';
import { readCurrentVeBetterRound } from '@/lib/vebetter/currentRound';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';
import { buildAutoVoteToggleClause, buildPreferencesClause, buildVoteClause } from '@/lib/vebetter/voteClause';

const WHY: Record<string, string> = {
  '0x8523c47f': 'navigator',
  '0x640ed183': 'delegated',
  '0x44c45349': 'activity',
  '0x68804cc0': 'activity',
  '0x71c6af49': 'voted',
  '0x05b27abd': 'auto',
  '0x742f62c3': 'power',
  '0x0cc9baf7': 'power',
  '0x08c379a0': 'power',
};

/** The contract's own reason for refusing each transaction, or null when it accepts it. */
async function readRefusals(wallet: string) {
  const { nodeUrl, xAllocationVotingAddress: contract } = getVeBetterNetworkConfig();
  const thor = ThorClient.at(nodeUrl);
  const roundId = (await readCurrentVeBetterRound()).currentRoundId;
  const [app] = await readRoundApps(roundId);
  const refusal = async (clauses: ReturnType<typeof buildVoteClause>[]) => {
    const last = (await thor.transactions.simulateTransaction(clauses, { caller: wallet })).at(-1);
    return last && !last.reverted ? null : WHY[last?.data.slice(0, 10) ?? ''] ?? 'other';
  };
  const [vote, autoVote] = await Promise.all([
    refusal([buildVoteClause({ to: contract, roundId, appIds: [app.id], powerWei: String(10n ** 18n) })]),
    refusal([buildPreferencesClause(contract, [app.id]), buildAutoVoteToggleClause(contract, wallet)]),
  ]);
  return { vote, autoVote };
}

/** Public chain facts for the voting trial. The QA host has no application API or database. */
export async function GET(request: NextRequest) {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!isQaStudioAccessAllowed(host) && !isDedicatedQaHost(host)) return new NextResponse('Not Found', { status: 404 });
  const wallet = request.nextUrl.searchParams.get('wallet') ?? '';
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) return NextResponse.json({ error: 'wallet' }, { status: 400 });
  const [ballot, autoVote, why] = await Promise.all([readBallot(wallet), readAutoVote(wallet), readRefusals(wallet)]);
  const contract = getVeBetterNetworkConfig().xAllocationVotingAddress;
  return NextResponse.json({ contract, ballot, autoVote, why }, { headers: { 'Cache-Control': 'no-store' } });
}
