import { previewV2Network } from '@/lib/rewards/multilevelPreviewDemand';
import { supabaseAdmin } from '@/lib/supabaseServer';

const ACTIVITY_TIMEOUT_MS = 1_500;

/** Only colours the picture, so the network never waits long for it and never fails because of it. */
export async function readFriendActivity(wallet: string): Promise<unknown> {
  const network = previewV2Network();
  if (!network) return null;
  try {
    const { data, error } = await supabaseAdmin
      .rpc('multilevel_preview_friends_v2', { p_network: network, p_wallet: wallet.toLowerCase() })
      .abortSignal(AbortSignal.timeout(ACTIVITY_TIMEOUT_MS));
    return error ? null : data;
  } catch {
    return null;
  }
}
