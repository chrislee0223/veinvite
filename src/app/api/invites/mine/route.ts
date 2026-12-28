import { NextRequest, NextResponse } from 'next/server';

import {
  applyAttemptDisplay,
  readMissionAttemptDisplays,
} from '@/lib/rewards/missionAutoResetDisplay';
import { normalizeAddress } from '@/lib/serverStore';
import { supabaseAdmin } from '@/lib/supabaseServer';
import {
  requireWalletSession,
  WalletAuthenticationError,
} from '@/lib/walletAuthServer';

const NO_STORE = { 'Cache-Control': 'no-store' };

type MissionRow = {
  invite_code: string;
  activation_network: string | null;
  apps_completed: number | null;
  vot3_converted: boolean | null;
  vote_completed: boolean | null;
};

/**
 * The signed-in wallet's own unfinished friend mission, so a friend who opens
 * VeInvite without the invite link can find the way back. Read only: evidence
 * is reconciled on the mission screen itself.
 */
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
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: NO_STORE },
      );
    }
    console.error('Failed to validate the mission wallet session:', error);
    return NextResponse.json({ error: 'Failed to validate wallet verification.' }, { status: 500 });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('invitations')
      .select('invite_code,activation_network,apps_completed,vot3_converted,vote_completed')
      .eq('invitee_wallet', wallet)
      .eq('status', 'ACTIVATING')
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) throw error;

    const row = (data as MissionRow[] | null)?.[0];
    if (!row) return NextResponse.json({ mission: null }, { headers: NO_STORE });

    const attempts = await readMissionAttemptDisplays([row]);
    const current = applyAttemptDisplay(row, attempts.get(row.invite_code));
    return NextResponse.json(
      {
        mission: {
          code: current.invite_code,
          appsCompleted: current.apps_completed ?? 0,
          conversionDone: current.vot3_converted ?? false,
          voteDone: current.vote_completed ?? false,
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error('Failed to load the wallet mission:', error);
    return NextResponse.json({ error: 'Failed to load the mission.' }, { status: 503, headers: NO_STORE });
  }
}
