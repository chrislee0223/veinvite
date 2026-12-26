'use client';

import {HomeClient} from '@/components/HomeClient';
import {PreviewV2Provider} from '@/components/PreviewV2';
import {QaWalletLauncherOverrideProvider} from '@/components/WalletControl';

/** The real home screen with a fixed wallet. The browser test answers every application request. */
export function QaRoundRewardHome() {
  return <QaWalletLauncherOverrideProvider value={{wallet:'0x'+'1'.repeat(40),isWalletModalOpen:false,isWalletActionPending:false}}>
    <PreviewV2Provider enabled><HomeClient showPreviewClaims previewV2 /></PreviewV2Provider>
  </QaWalletLauncherOverrideProvider>;
}
