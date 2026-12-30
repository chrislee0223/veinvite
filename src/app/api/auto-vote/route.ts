import { NextRequest, NextResponse } from 'next/server';

import { normalizeAddress } from '@/lib/serverStore';
import { readAutoVote } from '@/lib/vebetter/autoVote';
import {
  requireWalletSession,
  WalletAuthenticationError,
} from '@/lib/walletAuthServer';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** VeBetterDAO's automatic voting for the signed-in wallet. Read only; every change is signed in the wallet. */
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
    console.error('Failed to validate the automatic voting wallet session:', error);
    return NextResponse.json({ error: 'Failed to validate wallet verification.' }, { status: 500 });
  }

  try {
    return NextResponse.json({ autoVote: await readAutoVote(wallet) }, { headers: NO_STORE });
  } catch (error) {
    console.error('Failed to read automatic voting:', error);
    return NextResponse.json({ error: 'Failed to read automatic voting.' }, { status: 503, headers: NO_STORE });
  }
}
