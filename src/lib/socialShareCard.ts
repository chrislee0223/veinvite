export const VEINVITE_SITE_URL = 'https://veinvite.vercel.app';
export const SOCIAL_SHARE_CARD_VERSION = '20261008b';

export const INVITE_OG_IMAGE_URL =
  `${VEINVITE_SITE_URL}/veinvite-og-invite-v2.png`;
export const REWARD_OG_IMAGE_URL =
  `${VEINVITE_SITE_URL}/veinvite-og-reward-v2.png`;

/** One card per five-level reward type. Any other value keeps the general reward card. */
export const REWARD_TYPE_CARDS: Record<string, { title: string; description: string; image: string }> = {
  onboarding: {
    title: 'New invite reward on VeInvite',
    description: 'I brought a new friend to VeBetterDAO.',
    image: `${VEINVITE_SITE_URL}/veinvite-og-onboarding-v1.png`,
  },
  active: {
    title: 'Friend activity reward on VeInvite',
    description: 'My friends keep using VeBetterDAO.',
    image: `${VEINVITE_SITE_URL}/veinvite-og-active-v1.png`,
  },
  leader: {
    title: 'Leader reward on VeInvite',
    description: 'The most new friends this round.',
    image: `${VEINVITE_SITE_URL}/veinvite-og-leader-v1.png`,
  },
};

export function rewardTypeCard(value: unknown) {
  return typeof value === 'string' && Object.hasOwn(REWARD_TYPE_CARDS, value)
    ? REWARD_TYPE_CARDS[value] : null;
}

export function applySocialShareCardVersion(url: URL): URL {
  url.searchParams.set('v', SOCIAL_SHARE_CARD_VERSION);
  return url;
}

export function buildProductionSharePageUrl(
  kind: 'r' | 's' | 'i',
  key: string,
): string {
  const url = new URL(
    `/${kind}/${encodeURIComponent(key.trim())}`,
    VEINVITE_SITE_URL,
  );
  applySocialShareCardVersion(url);
  return url.toString();
}
