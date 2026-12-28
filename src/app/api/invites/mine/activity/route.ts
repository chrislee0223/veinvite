import { NextRequest, NextResponse } from 'next/server';

import { normalizeAddress } from '@/lib/serverStore';
import { readVoteActivity } from '@/lib/vebetter/voteActivity';
import {
  requireWalletSession,
  WalletAuthenticationError,
} from '@/lib/walletAuthServer';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** The signed-in friend's own activity for the vote step. Read only, straight from the chain. */
export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get('wallet');
  if (!requested) {
    return NextResponse.json({ error: 'wallet query parameter is required' }, { status: 400 });
  }
  const wallet = normalizeAddress(requested);

  try {
    await requireWalletSession({ request, expectedWallet: wallet });
  } catch (error) {
    if (error instanceof WalletAuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    }
    console.error('Failed to validate the activity wallet session:', error);
    return NextResponse.json({ error: 'Failed to validate wallet verification.' }, { status: 500 });
  }

  try {
    return NextResponse.json({ activity: await readVoteActivity(wallet) }, { headers: NO_STORE });
  } catch (error) {
    console.error('Failed to read the vote activity:', error);
    return NextResponse.json({ error: 'Failed to read the activity.' }, { status: 503, headers: NO_STORE });
  }
}
