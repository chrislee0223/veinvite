export const WALLET_AUTH_ACTIVITY_EVENT =
  'veinvite-wallet-auth-activity';

type ActiveWalletAuthentication = {
  walletAddress: string;
  promise: Promise<void>;
  cancel: () => void;
  generation: number;
  signingSince?: number;
};

let authenticationGeneration = 0;
let activeAuthentication: ActiveWalletAuthentication | null = null;
let activeWalletProviderReconciliation: Promise<unknown> | null = null;

function emitActivityChange() {
  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(
    new CustomEvent(WALLET_AUTH_ACTIVITY_EVENT, {
      detail: {
        walletAddress:
          activeAuthentication?.walletAddress ?? null,
        isAuthenticating: activeAuthentication !== null,
        generation: authenticationGeneration,
      },
    }),
  );
}

export function getActiveWalletAuthentication():
ActiveWalletAuthentication | null {
  return activeAuthentication;
}

/** Only the current wallet-owned prompt contributes to the slow-signing notice. */
export function walletSigningSince(wallet: string): number | undefined {
  const active = activeAuthentication;
  return active?.walletAddress === wallet && isWalletAuthenticationGenerationCurrent(active.generation)
    ? active.signingSince : undefined;
}

export function setWalletSigning(generation: number, signing: boolean): void {
  const active = activeAuthentication;
  if (!active || active.generation !== generation || !isWalletAuthenticationGenerationCurrent(generation)) return;
  active.signingSince = signing ? Date.now() : undefined;
  emitActivityChange();
}

export function isWalletAuthenticationInProgress(): boolean {
  return activeAuthentication !== null;
}

export function createWalletAuthenticationGeneration(): number {
  authenticationGeneration += 1;
  return authenticationGeneration;
}

export function isWalletAuthenticationGenerationCurrent(
  generation: number,
): boolean {
  return generation === authenticationGeneration;
}

export function setActiveWalletAuthentication(
  authentication: ActiveWalletAuthentication,
): void {
  activeAuthentication = authentication;
  emitActivityChange();
}

export function clearActiveWalletAuthentication(
  promise: Promise<void>,
): void {
  if (activeAuthentication?.promise !== promise) {
    return;
  }

  activeAuthentication = null;
  emitActivityChange();
}

// Only after the wallet SDK confirms an explicit disconnect may a cancelled
// and unresolved wallet-owned signing prompt stop blocking a future session.
// The generation check still rejects any late signature from that old prompt.
// Never invoke this for a passive provider gap or a mere display timeout.
export function releaseCancelledWalletAuthenticationAfterDisconnect(): boolean {
  const active = activeAuthentication;
  if (
    !active ||
    isWalletAuthenticationGenerationCurrent(active.generation)
  ) {
    return false;
  }

  activeAuthentication = null;
  emitActivityChange();
  return true;
}

export function cancelActiveWalletAuthentication():
ActiveWalletAuthentication | null {
  authenticationGeneration += 1;

  const current = activeAuthentication;

  // Keep the cancelled authentication registered until its wallet-owned
  // signing promise actually settles. AbortController can stop VeInvite fetch
  // work, but it cannot reliably dismiss a VeWorld requestCertificate prompt.
  // Retaining the slot prevents a rapid A -> B -> C switch from opening a new
  // prompt while the previous wallet UI is still alive.
  current?.cancel();
  emitActivityChange();

  return current;
}

export async function waitForWalletProviderReconciliation(): Promise<void> {
  const current = activeWalletProviderReconciliation;

  if (!current) {
    return;
  }

  try {
    await current;
  } catch {
    // The owner of the provider reconciliation reports its own failure.
    // Authentication only needs the wallet transport to stop mutating before
    // it opens a VeWorld signing prompt.
  }
}

export async function runWalletProviderReconciliation<T>(
  operation: () => Promise<T>,
  queueTimeoutMs = 5_000,
): Promise<T> {
  const deadline = Date.now() + queueTimeoutMs;
  while (activeWalletProviderReconciliation) {
    const previous = activeWalletProviderReconciliation;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const settled = await Promise.race([
        previous.then(
          () => true,
          () => true,
        ),
        new Promise<false>((resolve) => {
          timeout = setTimeout(
            () => resolve(false),
            Math.max(0, deadline - Date.now()),
          );
        }),
      ]);
      if (!settled) {
        // Reject only the queued attempt. Never release a wallet transport
        // operation that has not actually settled, or a late signer could race
        // a new account reconciliation.
        throw new Error('Wallet provider synchronization is still pending.');
      }
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }

  const run = operation();
  activeWalletProviderReconciliation = run;

  try {
    return await run;
  } finally {
    if (activeWalletProviderReconciliation === run) {
      activeWalletProviderReconciliation = null;
    }
  }
}
