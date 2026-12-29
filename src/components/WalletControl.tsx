'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import dynamic from 'next/dynamic';

import {
  useAccountModal,
  useConnectModal,
  useWallet,
} from '@vechain/vechain-kit';

import { nodeWallet } from '@/lib/networkAppViewHelpers';
import {
  useWalletAuthentication,
} from '@/hooks/useWalletAuthentication';
import {
  reportProductAnalyticsEvent,
} from '@/lib/productAnalytics';
import {
  releaseCancelledWalletAuthenticationAfterDisconnect,
} from '@/lib/walletAuthenticationCoordinator';
import {
  markWalletConnectIntent,
  settleExplicitWalletDisconnect,
} from '@/lib/walletConnectionResume';

import {
  captureScreenStill,
  clearScreenStill,
  watchScreenStill,
} from '@/lib/screenStill';

const WalletButton = dynamic(
  () =>
    import(
      '@vechain/vechain-kit'
    ).then((mod) => mod.WalletButton),
  {
    ssr: false,
  },
);

const WALLET_SESSION_INVALID_EVENT =
  'veinvite-wallet-session-invalid';

type QaWalletLauncherOverride = {
  wallet: string | null;
  isWalletActionPending?: boolean;
  isWalletModalOpen?: boolean;
};

const QaWalletLauncherOverrideContext =
  createContext<QaWalletLauncherOverride | null>(null);

export function QaWalletLauncherOverrideProvider({
  value,
  children,
}: {
  value: QaWalletLauncherOverride;
  children: ReactNode;
}) {
  return (
    <QaWalletLauncherOverrideContext.Provider value={value}>
      {children}
    </QaWalletLauncherOverrideContext.Provider>
  );
}

export function useActiveWallet():
  | string
  | null {
  const qaOverride = useContext(
    QaWalletLauncherOverrideContext,
  );
  const { account } = useWallet();

  if (qaOverride) {
    return qaOverride.wallet;
  }

  // VeChainKit is the canonical connection state for VeInvite because it
  // unifies VeWorld and WalletConnect. Keeping every screen on this same
  // source prevents stale DAppKit/VeChainKit connection state from diverging.
  return account?.address ?? null;
}

// Home is unmounted by WalletSessionGate as soon as the old cookie is
// cleared. The SDK still has to disconnect *after* that point. Keep the
// account observer and action lock mounted for the whole transition.
function useWalletActionState(wallet: string | null) {
  const walletRef = useRef(wallet);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    walletRef.current = wallet;
  }, [wallet]);
  return { walletRef, busy, pending, setPending };
}

const WalletActionContext = createContext<ReturnType<typeof useWalletActionState> | null>(null);

export function WalletActionProvider({ children }: { children: ReactNode }) {
  const { account } = useWallet();
  const actions = useWalletActionState(account?.address ?? null);
  useEffect(watchScreenStill, []);
  return <WalletActionContext.Provider value={actions}>{children}</WalletActionContext.Provider>;
}

export function useWalletActionPending() {
  return useContext(WalletActionContext)?.pending ?? false;
}

export function useWalletLauncher() {
  const qaOverride = useContext(
    QaWalletLauncherOverrideContext,
  );
  const wallet = useActiveWallet();
  const { disconnect } = useWallet();
  const { clearWalletSession } =
    useWalletAuthentication();
  const standalone = useWalletActionState(wallet);
  const { walletRef, busy, pending: isWalletActionPending, setPending } =
    useContext(WalletActionContext) ?? standalone;

  const {
    open: openConnectModal,
    isOpen: isConnectModalOpen,
  } = useConnectModal();

  const {
    open: openAccountModal,
    isOpen: isAccountModalOpen,
  } = useAccountModal();

  const openWallet = useCallback(() => {
    // During logout/switch the visible account can disappear before the
    // underlying VeWorld/WalletConnect transport has finished disconnecting.
    // Do not let any home/settings connect button start a new handshake inside
    // that short teardown window.
    if (busy.current) {
      return;
    }

    if (wallet) {
      openAccountModal();
      return;
    }

    // Mobile browsers can suspend JavaScript while VeWorld is approving the
    // connection. Record this explicit attempt so the provider can reconcile
    // persisted dapp-kit state as soon as the browser becomes active again.
    reportProductAnalyticsEvent({
      eventName: 'wallet_connect_started',
      flowKey: 'home',
    });
    markWalletConnectIntent();
    openConnectModal();
  }, [
    busy,
    wallet,
    openAccountModal,
    openConnectModal,
  ]);

  const performDisconnect = useCallback(async () => {
    const previousWallet = walletRef.current;
    captureScreenStill();

    // Never tear down the provider if this browser's VeInvite session could not
    // be revoked. Keeping the current wallet connected leaves the user in a
    // recoverable state instead of producing a stale-cookie/startup deadlock.
    try {
      await clearWalletSession();
    } catch (error) {
      console.error(
        'Failed to clear VeInvite wallet session:',
        error,
      );
      throw error;
    }

    try {
      await disconnect();
    } catch (error) {
      console.error(
        'Failed to disconnect wallet:',
        error,
      );
      // The server session is already gone but the provider is still present.
      // Re-arm verification so the current wallet can recover instead of being
      // stranded behind a non-interactive loading surface.
      window.dispatchEvent(
        new Event(WALLET_SESSION_INVALID_EVENT),
      );
      throw error;
    }

    const released =
      await settleExplicitWalletDisconnect({
        previousWallet,
        readCurrentWallet: () => walletRef.current,
      });

    if (!released) {
      window.dispatchEvent(
        new Event(WALLET_SESSION_INVALID_EVENT),
      );
      throw new Error(
        'Wallet disconnect did not finish.',
      );
    }

    releaseCancelledWalletAuthenticationAfterDisconnect();
    clearScreenStill();
  }, [
    clearWalletSession,
    disconnect,
    walletRef,
  ]);

  const disconnectWallet = useCallback(async () => {
    if (busy.current) {
      return;
    }

    busy.current = true;
    setPending(true);

    try {
      await performDisconnect();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, [
    busy,
    setPending,
    performDisconnect,
  ]);

  const connectAnotherWallet =
    useCallback(async () => {
      if (busy.current) {
        return;
      }

      busy.current = true;
      setPending(true);

      try {
        if (walletRef.current) {
          await performDisconnect();
          // A provider may have already selected B during teardown.
          if (walletRef.current) return;
        }

        // The old browser session is gone, the provider account has actually
        // released, and stale VeWorld persistence has been removed twice around
        // transport settlement. Only now start a genuinely new handshake.
        reportProductAnalyticsEvent({
          eventName: 'wallet_connect_started',
          flowKey: 'home',
        });
        markWalletConnectIntent();
        openConnectModal();
      } finally {
        busy.current = false;
        setPending(false);
      }
    }, [
      busy,
      setPending,
      walletRef,
      openConnectModal,
      performDisconnect,
    ]);

  if (qaOverride) {
    return {
      wallet: qaOverride.wallet,
      openWallet: () => {},
      connectAnotherWallet: async () => {},
      disconnectWallet: async () => {},
      isWalletActionPending:
        qaOverride.isWalletActionPending ?? false,
      isWalletModalOpen:
        qaOverride.isWalletModalOpen ?? false,
    };
  }

  return {
    wallet,
    openWallet,
    connectAnotherWallet,
    disconnectWallet,
    isWalletActionPending,
    isWalletModalOpen:
      isConnectModalOpen ||
      isAccountModalOpen,
  };
}

export function WalletControl() {
  const {
    wallet,
    disconnectWallet,
    isWalletActionPending,
  } = useWalletLauncher();

  const handleDisconnect =
    useCallback(async () => {
      try {
        await disconnectWallet();
      } catch (error) {
        console.error(
          'Failed to disconnect wallet:',
          error,
        );
      }
    }, [disconnectWallet]);

  return (
    <div className="walletControl">
      {wallet ? (
        <>
          <span className="walletAddress">
            {nodeWallet(wallet)}
          </span>

          <button
            type="button"
            className="walletDisconnect"
            disabled={isWalletActionPending}
            onClick={() => {
              void handleDisconnect();
            }}
          >
            Disconnect
          </button>
        </>
      ) : null}

      <WalletButton />
    </div>
  );
}
