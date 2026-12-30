import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import { AppProviders } from '@/components/AppProviders';
import { LocaleDocumentSync } from '@/components/LocaleDocumentSync';
import { LocaleHydrationShield } from '@/components/LocaleHydrationShield';
import { PreviewV2Provider } from '@/components/PreviewV2';
import { UsageAnalyticsTracker } from '@/components/UsageAnalyticsTracker';
import { previewV2Network } from '@/lib/rewards/multilevelPreviewDemand';
import { HOME_PREFETCH_SCRIPT } from '@/lib/homeStartupPrefetch';
import { INVITE_PREFETCH_SCRIPT } from '@/lib/invitePagePrefetch';
import { FIRST_LOAD_RECOVERY_SCRIPT } from '@/lib/stableAssetUrls';
import { THEME_BOOT_SCRIPT } from '@/lib/theme';
import { INVITE_OG_IMAGE_URL } from '@/lib/socialShareCard';
import './globals.css';
import './header-language-flags.css';
import './localized-typography.css';
import './localization-final-polish.css';
import './notification-i18n-hardening.css';
import './notification-history-polish.css';
import './notification-runtime-ux-fix.css';
import './notification-i18n-final-hardening.css';
import './ui-safety.css';
import './final-ui-hardening.css';
import './podium-laurel-option-c.css';
import './podium-laurel-size-tuning.css';
import './leaderboard-podium-layout-guard.css';
import './wallet-confirmation-unified.css';
import './language-picker-mobile.css';
import './settings-language-direction.css';
import './legal-ui-consistency.css';
import './leaderboard-mobile-table-tuning.css';
import './leaderboard-card-height-stability.css';
import './leaderboard-country-horizontal-balance.css';
import './leaderboard-country-row-capacity.css';
import './leaderboard-column-alignment-guard.css';
import './leaderboard-rtl-hardening.css';
import './game-ui.css';
import './wallet-window.css';
import './game-home.css';
import './popup-unify.css';
import './vote-ballot.css';

const siteUrl = 'https://veinvite.vercel.app';
const title = 'VeInvite | Verified onboarding for VeBetterDAO';
const description =
  'VeInvite verifies referral onboarding using wallet entry history, qualifying VeBetterDAO activity, and governance participation.';
const defaultImageUrl = INVITE_OG_IMAGE_URL;
const defaultImageAlt = 'VeInvite — Verified onboarding for VeBetterDAO';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title,
  description,
  applicationName: 'VeInvite',
  alternates: {
    canonical: '/',
  },
  icons: {
    icon: '/veinvite-logo.webp',
    shortcut: '/veinvite-logo.webp',
  },
  openGraph: {
    title,
    description,
    url: siteUrl,
    siteName: 'VeInvite',
    type: 'website',
    images: [
      {
        url: defaultImageUrl,
        width: 1200,
        height: 600,
        alt: defaultImageAlt,
        type: 'image/png',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: [defaultImageUrl],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  const usageAnalyticsEnabled =
    process.env.VERCEL_ENV === 'production';

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: FIRST_LOAD_RECOVERY_SCRIPT }}
        />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: HOME_PREFETCH_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: INVITE_PREFETCH_SCRIPT }} />
      </head>
      <body>
        <LocaleHydrationShield />
        <PreviewV2Provider enabled={Boolean(previewV2Network())}>
        <AppProviders>
          <LocaleDocumentSync />
          {usageAnalyticsEnabled ? <UsageAnalyticsTracker /> : null}
          {children}
        </AppProviders>
        </PreviewV2Provider>
      </body>
    </html>
  );
}
