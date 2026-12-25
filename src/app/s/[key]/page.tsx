import type { Metadata } from 'next';

import { PermanentReferralClient } from '@/components/PermanentReferralClient';
import { WalletSessionGate } from '@/components/WalletSessionGate';
import {
  buildProductionSharePageUrl,
  REWARD_OG_IMAGE_URL,
  rewardTypeCard,
} from '@/lib/socialShareCard';

const TITLE = 'Earn B3TR with VeInvite';
const DESCRIPTION =
  'Invite. Verify. Earn. Turn genuine referrals into B3TR rewards.';
const CARD_ALT =
  'Earn B3TR with VeInvite — Invite. Verify. Earn.';

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ card?: string | string[] }>;
}): Promise<Metadata> {
  const [{ key }, { card: requested }] = await Promise.all([params, searchParams]);
  const card = rewardTypeCard(requested);
  const title = card?.title ?? TITLE;
  const description = card?.description ?? DESCRIPTION;
  const pageUrl = buildProductionSharePageUrl('s', key) +
    (card ? `&card=${requested}` : '');
  const imageUrl = card?.image ?? REWARD_OG_IMAGE_URL;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      url: pageUrl,
      siteName: 'VeInvite',
      type: 'website',
      images: [
        {
          url: imageUrl,
          width: 1200,
          height: 600,
          alt: card ? `${title} — ${description}` : CARD_ALT,
          type: 'image/png',
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [imageUrl],
    },
    robots: {
      index: false,
      follow: false,
      googleBot: {
        index: false,
        follow: false,
      },
    },
  };
}

export default async function SocialReferralPage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params;

  return (
    <WalletSessionGate>
      <PermanentReferralClient referralKey={key.trim()} />
    </WalletSessionGate>
  );
}
