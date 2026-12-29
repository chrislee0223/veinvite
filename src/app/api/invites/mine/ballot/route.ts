import { NextRequest, NextResponse } from 'next/server';

import { normalizeAddress } from '@/lib/serverStore';
import { readBallot } from '@/lib/vebetter/ballot';
import {
  requireWalletSession,
  WalletAuthenticationError,
} from '@/lib/walletAuthServer';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** The apps the signed-in friend can vote for now. Read only; the vote itself is signed in their wallet. */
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
    console.error('Failed to validate the ballot wallet session:', error);
    return NextResponse.json({ error: 'Failed to validate wallet verification.' }, { status: 500 });
  }

  try {
    return NextResponse.json({ ballot: await readBallot(wallet) }, { headers: NO_STORE });
  } catch (error) {
    console.error('Failed to read the ballot:', error);
    return NextResponse.json({ error: 'Failed to read the ballot.' }, { status: 503, headers: NO_STORE });
  }
}
