import 'server-only';
import { supabaseAdmin } from '@/lib/supabaseServer';
import { buildProductionSharePageUrl } from '@/lib/socialShareCard';
import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';
import { formatWeiAsB3tr } from '@/lib/reporting/roundReport';
import { shareCopy } from './multilevelSharePolicy';
import { walletRounds } from './multilevelWalletApi';
import type { XBrowserLink } from './rewardXConnectLink';
import { rewardReceiptXIntentUrl, rewardXPromotionShareUrl } from './rewardReceiptShare';

export type XConnectShare = { connected: boolean; intentUrl: string | null; shareDeadline?: string };

/** Whether the wallet has its X account, and the prepared post while the reward can still be earned. */
export async function readXConnectShare({ wallet, reference }: XBrowserLink): Promise<XConnectShare> {
  const { network } = getVeBetterNetworkConfig();
  const proof = await supabaseAdmin.from('reward_x_promotion_oauth_proofs').select('x_author_id')
    .eq('network', network).eq('recipient_wallet', wallet).maybeSingle();
  if (proof.error) throw new Error('X connection could not be read.');
  if (!proof.data) return { connected: false, intentUrl: null };

  if (reference.startsWith('ml:')) {
    const token = reference.slice(3);
    for (const row of await walletRounds(network, wallet)) {
      const offer = row.offers.find(o => o.token === token && o.state === 'OFFERED' && Date.parse(o.deadline) > Date.now());
      if (offer?.link) return { connected: true, shareDeadline: offer.deadline,
        intentUrl: `https://x.com/intent/post?text=${encodeURIComponent(shareCopy(row, offer.link))}` };
    }
    return { connected: true, intentUrl: null };
  }

  const [offer, split, key] = await Promise.all([
    supabaseAdmin.from('reward_x_promotion_opportunities').select('share_token,post_deadline_at')
      .eq('invite_code', reference).eq('network', network).eq('recipient_wallet', wallet).maybeSingle(),
    supabaseAdmin.from('reward_x_promotion_splits').select('base_amount_wei::text')
      .eq('invite_code', reference).eq('network', network).eq('recipient_wallet', wallet).maybeSingle(),
    supabaseAdmin.from('referral_links').select('referral_key')
      .eq('inviter_wallet', wallet).eq('status', 'ACTIVE').maybeSingle(),
  ]);
  if (offer.error || split.error || key.error) throw new Error('X share could not be read.');
  const base = (split.data as { base_amount_wei?: unknown } | null)?.base_amount_wei;
  if (!offer.data || typeof base !== 'string' || !key.data?.referral_key ||
    Date.parse(offer.data.post_deadline_at) <= Date.now()) return { connected: true, intentUrl: null };
  const referralUrl = rewardXPromotionShareUrl({
    referralUrl: buildProductionSharePageUrl('s', key.data.referral_key),
    shareToken: String(offer.data.share_token ?? ''),
  });
  return { connected: true, shareDeadline: offer.data.post_deadline_at, intentUrl: referralUrl
    ? rewardReceiptXIntentUrl({ locale: 'en', amountB3tr: formatWeiAsB3tr(base, 18), referralUrl }) : null };
}
