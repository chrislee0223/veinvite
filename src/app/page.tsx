import {PreviewV2Provider} from '@/components/PreviewV2';
import {previewV2Network} from '@/lib/rewards/multilevelPreviewDemand';
import { ActiveWalletRewardReceiptNotice } from '@/components/ActiveWalletRewardReceiptNotice';
import { HomeClient } from '@/components/HomeClient';
import { previewClaimNetwork } from '@/lib/rewards/multilevelPreviewConfig';
import { InviteStatusAutoRefresh } from '@/components/InviteStatusAutoRefresh';
import { WalletSessionGate } from '@/components/WalletSessionGate';
import { readWalletSessionBootstrapForFirstPaint } from '@/lib/walletSessionBootstrapServer';
import { readPublicSharedPoolFirstPaintForecast } from '@/lib/rewards/publicRewardForecastFirstPaint';

// Seed only the approved current-cohort quote, never historical reward estimates.
export default async function HomePage() {
  const [bootstrap, initialRewardForecast] = await Promise.all([
    readWalletSessionBootstrapForFirstPaint(),
    readPublicSharedPoolFirstPaintForecast(),
  ]);

  const initialSessionWallet =
    bootstrap.initialSessionWallet;

  return (
    <>
      <span
        hidden
        data-veinvite-session-bootstrap={
          initialSessionWallet
            ? 'verified'
            : 'none'
        }
        data-veinvite-session-wallet={
          initialSessionWallet ?? ''
        }
      />
      <WalletSessionGate
        initialSessionWallet={
          initialSessionWallet
        }
        initialRestrictionKind={
          bootstrap.initialRestrictionKind === 'BLACKLIST'
            ? 'BLACKLIST'
            : null
        }
        initialLegalConsentStatus={
          bootstrap.initialLegalConsentStatus
        }
      >
        <InviteStatusAutoRefresh />
        <PreviewV2Provider enabled={Boolean(previewV2Network())}>
        <HomeClient initialRewardForecast={initialRewardForecast} showPreviewClaims={Boolean(previewClaimNetwork())} previewV2={Boolean(previewV2Network())} />
        </PreviewV2Provider>
        <ActiveWalletRewardReceiptNotice />
      </WalletSessionGate>
    </>
  );
}
