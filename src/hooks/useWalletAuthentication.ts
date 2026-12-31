'use client';

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import * as Sentry from '@sentry/nextjs';
import {
  useSignMessage,
  useWallet as useVeChainKitWallet,
} from '@vechain/vechain-kit';
import {
  useWallet as useDappKitWallet,
} from '@vechain/dapp-kit-react';

import {
  cancelActiveWalletAuthentication,
  clearActiveWalletAuthentication,
  createWalletAuthenticationGeneration,
  getActiveWalletAuthentication,
  isWalletAuthenticationGenerationCurrent,
  setActiveWalletAuthentication,
  setWalletSigning,
  waitForWalletProviderReconciliation,
} from '@/lib/walletAuthenticationCoordinator';
import {
  reportProductAnalyticsEvent,
} from '@/lib/productAnalytics';
import { USAGE_ANALYTICS_WALLET_AUTH_EVENT } from '@/lib/usageAnalyticsPreference';
import { walletAuthFailureBucket } from '@/lib/walletAuthAnalyticsFailure';
import {
  submitWalletProofOnce,
  WalletProofDeliveryInterrupted,
  walletVerificationDiagnostic,
} from '@/lib/walletPostSign';
import { fetchWithin } from '@/lib/fetchWithin';
import { fetchWalletSessionWithTransientRetry } from '@/lib/walletSessionReadRetry';

const WALLET_PATTERN =
  /^0x[0-9a-fA-F]{40}$/;
const WALLET_SIGNATURE_SETTLE_MS = 350;
const WALLET_PROVIDER_SETTLE_TIMEOUT_MS = 5_000;
const CANCEL_SETTLE_TIMEOUT_MS = 1_000;
const SESSION_CLEAR_RETRY_DELAYS_MS =
  [0, 180, 420] as const;

type SessionResponse = {
  authenticated?: boolean;
  walletAddress?: string;
  expiresAt?: string;
  error?: string;
};

type ChallengeResponse = {
  walletAddress?: string;
  nonce?: string;
  expiresAt?: string;
  message?: string;
  origin?: string;
  network?: string;
  error?: string;
  code?: string;
};

type VerifyResponse = {
  walletAddress?: string;
  expiresAt?: string;
  error?: string;
  code?: string;
  referenceId?: string;
};

// A stable, non-secret support code is more useful than a generic failure
// screen. Preserve the original error message for existing recovery paths.
// Support staff can now distinguish referral-login failures from Home login
// without collecting wallet addresses, referral tokens, or full URLs.
function walletAuthAnalyticsFlow(): 'permanent_referral' | 'legacy_invite' | 'home' | 'none' {
  if (typeof window === 'undefined') return 'none';
  const pathname = window.location.pathname;
  if (pathname.startsWith('/r/')) return 'permanent_referral';
  if (pathname.startsWith('/i/')) return 'legacy_invite';
  if (pathname === '/') return 'home';
  return 'none';
}

export class WalletAuthenticationFailure extends Error {
  readonly code: string;
  readonly referenceId: string | null;

  constructor(
    message: string,
    code: string,
    referenceId: string | null = null,
  ) {
    super(message);
    this.name = 'WalletAuthenticationFailure';
    this.code = code;
    this.referenceId = referenceId;
  }
}

type WalletCertificate = {
  purpose: 'agreement';
  payload: {
    type: 'text';
    content: string;
  };
  domain: string;
  timestamp: number;
  signer: string;
  signature: string;
};

function wait(
  milliseconds: number,
): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timeoutId: number | undefined;

  const timeout = new Promise<never>(
    (_, reject) => {
      timeoutId = window.setTimeout(
        () => reject(new Error(message)),
        timeoutMs,
      );
    },
  );

  try {
    return await Promise.race([
      promise,
      timeout,
    ]);
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  }
}

async function readJson<T>(
  response: Response,
): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error(
      `VeInvite returned an invalid response (${response.status}).`,
    );
  }
}

function isCancelledAuthentication(error: unknown, stage: string): boolean {
  // EIP-1193 explicit user rejection may be returned as a plain object.
  // Restrict it to the wallet prompt, never a server denial or session error.
  if (stage === 'AUTH_WALLET_SIGNATURE' && error !== null && typeof error === 'object' &&
      'code' in error && error.code === 4001) return true;
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }

  if (!(error instanceof Error)) {
    return false;
  }

  const message = error.message.trim().toLowerCase();

  return (
    message === 'wallet verification was cancelled.' ||
    message === 'user rejected request' ||
    message === 'user rejected the request.'
  );
}

export function useWalletAuthentication() {
  const { signMessage } =
    useSignMessage();
  const {
    connection,
    account,
  } = useVeChainKitWallet();
  const {
    account: dappKitAccount,
    requestCertificate,
  } = useDappKitWallet();

  const [
    isAuthenticating,
    setIsAuthenticating,
  ] = useState(false);

  // Callbacks can outlive the render that started signing. Read the current
  // provider before using a challenge and again when VeWorld returns.
  const providerRef = useRef({ account, dappKitAccount, connection, requestCertificate, signMessage });
  useLayoutEffect(() => {
    providerRef.current = { account, dappKitAccount, connection, requestCertificate, signMessage };
  }, [account, dappKitAccount, connection, requestCertificate, signMessage]);

  const ensureWalletSession =
    useCallback(
      async (
        rawWalletAddress: string,
      ): Promise<void> => {
        const walletAddress =
          rawWalletAddress
            .trim()
            .toLowerCase();

        if (
          !WALLET_PATTERN.test(
            walletAddress,
          )
        ) {
          throw new Error(
            'Connected wallet address is invalid.',
          );
        }

        const assertWalletUnchanged = (mustBePresent = false) => {
          const current = providerRef.current;
          const address = current.account?.address?.trim().toLowerCase();
          const native = current.dappKitAccount?.trim().toLowerCase();
          // A brief provider gap on mobile resume is not a different wallet.
          if ((mustBePresent && !address) || (address && address !== walletAddress) ||
              (current.connection.isConnectedWithDappKit && native && native !== walletAddress)) {
            throw new WalletAuthenticationFailure(
              'The connected wallet changed. Select the intended account again.',
              'AUTH_VERIFY_WALLET_CHANGED',
            );
          }
        };

        // Wallet authentication is browser-global, not hook-instance-local.
        // WalletSessionGate and WalletControl both consume this hook, so a
        // component-local ref can otherwise leave an old signature request
        // alive while another component starts or clears a new wallet flow.
        while (true) {
          // An old queued B must never cancel a newer C after waiting for A.
          const selected = providerRef.current.account?.address?.trim().toLowerCase();
          if (selected && selected !== walletAddress) {
            throw new WalletAuthenticationFailure('Wallet verification was cancelled.', 'AUTH_WALLET_REQUEST_CANCELLED');
          }
          const currentAuthentication =
            getActiveWalletAuthentication();

          if (!currentAuthentication) {
            break;
          }

          const currentIsLive =
            isWalletAuthenticationGenerationCurrent(
              currentAuthentication.generation,
            );

          if (
            currentIsLive &&
            currentAuthentication.walletAddress ===
              walletAddress
          ) {
            return currentAuthentication.promise;
          }

          // Invalidate and abort stale fetch work immediately, but keep the
          // browser-global slot occupied until the wallet-owned signing promise
          // settles. VeWorld requestCertificate cannot always be dismissed by
          // AbortController, so this also serializes rapid A -> B -> C switches.
          const staleAuthentication = currentIsLive
            ? cancelActiveWalletAuthentication()
            : currentAuthentication;

          try {
            await staleAuthentication?.promise;
          } catch {
            // The stale wallet proof is intentionally invalidated. Continue
            // only after its wallet-owned signing request has settled.
          }
        }

        const generation =
          createWalletAuthenticationGeneration();
        const controller =
          new AbortController();

        const assertStillCurrent = () => {
          if (
            !isWalletAuthenticationGenerationCurrent(
              generation,
            )
          ) {
            throw new Error(
              'Wallet verification was cancelled.',
            );
          }
        };

        const readCurrentSession = async () => {
          // Only the idempotent GET is retried, and only for transport
          // errors or transient HTTP 5xx. This never repeats a wallet
          // signing prompt or an unsuccessful cryptographic proof.
          const response = await fetchWalletSessionWithTransientRetry({
            signal: controller.signal,
            fetchSession: () => fetchWithin(10_000,
              '/api/auth/session',
              {
                method: 'GET',
                cache: 'no-store',
                credentials: 'include',
                signal: controller.signal,
              },
            ),
          });
          const session =
            await readJson<SessionResponse>(response);

          if (!response.ok) {
            throw new Error(
              session.error ||
                'Could not check wallet verification.',
            );
          }

          return session;
        };

        let run!: Promise<void>;
        let failureStage = 'AUTH_SESSION_CHECK';

        run = (async () => {
          setIsAuthenticating(true);

          try {
            const session =
              await readCurrentSession();

            assertStillCurrent();

            if (
              session.authenticated === true &&
              session.walletAddress
                ?.toLowerCase() ===
                walletAddress
            ) {
              return;
            }

            if (session.authenticated) {
              failureStage = 'AUTH_SESSION_WALLET_MISMATCH';
              // A provider can momentarily report a different account while
              // VeWorld/WalletConnect is restoring or while locale/UI state is
              // changing. Never destroy the known-good browser session or open
              // a new phone Sign prompt from that transient mismatch. A real
              // wallet switch must go through VeInvite's explicit switch flow,
              // which clears this browser session before connecting the next
              // wallet.
              throw new WalletAuthenticationFailure(
                'The connected wallet changed while a verified VeInvite session is active. Use Connect another wallet to switch wallets.',
                'AUTH_SESSION_WALLET_MISMATCH',
              );
            }

            failureStage = 'AUTH_CHALLENGE_REQUEST';
            const challengeResponse =
              await fetchWithin(15_000,
                '/api/auth/challenge',
                {
                  method: 'POST',
                  credentials: 'include',
                  headers: {
                    'Content-Type':
                      'application/json',
                  },
                  body: JSON.stringify({
                    walletAddress,
                  }),
                  signal: controller.signal,
                },
              );

            const challenge =
              await readJson<ChallengeResponse>(
                challengeResponse,
              );

            if (
              !challengeResponse.ok ||
              !challenge.message ||
              !challenge.nonce ||
              !challenge.expiresAt
            ) {
              throw new WalletAuthenticationFailure(
                challenge.error ||
                  'Could not create wallet verification.',
                challenge.code === 'RATE_LIMITED'
                  ? 'AUTH_RATE_LIMITED'
                  : challenge.code === 'RATE_LIMIT_UNAVAILABLE'
                    ? 'AUTH_RATE_LIMIT_UNAVAILABLE'
                    : failureStage,
              );
            }

            assertStillCurrent();

            let signature: string | undefined;
            let certificate:
              | WalletCertificate
              | undefined;
            let proofType:
              | 'typed_data'
              | 'certificate'
              | 'message'
              | undefined;

            failureStage = 'AUTH_WALLET_PROVIDER';
            const connection = providerRef.current.connection;
            if (
              connection.isConnectedWithDappKit
            ) {
              await withTimeout(
                waitForWalletProviderReconciliation(),
                WALLET_PROVIDER_SETTLE_TIMEOUT_MS,
                'Wallet connection is still synchronizing. Please try again.',
              );
              assertStillCurrent();

              await wait(WALLET_SIGNATURE_SETTLE_MS);
              assertStillCurrent();
              assertWalletUnchanged(true);
              const { account, dappKitAccount, requestCertificate } = providerRef.current;
              const signer =
                account?.address
                  ?.trim()
                  .toLowerCase() ||
                walletAddress;
              const dappSigner =
                dappKitAccount
                  ?.trim()
                  .toLowerCase() || null;

              if (
                !providerRef.current.connection.isConnectedWithDappKit ||
                signer !== walletAddress ||
                dappSigner !== walletAddress
              ) {
                throw new Error(
                  'Wallet connection is still synchronizing. Please disconnect and reconnect the wallet.',
                );
              }

              const signCertificateProof =
                async () => {
                  setWalletSigning(generation, true);
                  try {
                  const certResponse =
                    await requestCertificate(
                      {
                        purpose:
                          'agreement',
                        payload: {
                          type:
                            'text',
                          content:
                            challenge.message!,
                        },
                      },
                      {
                        signer,
                      },
                    );

                  assertStillCurrent();

                  signature =
                    certResponse.signature;
                  certificate = {
                    purpose:
                      'agreement',
                    payload: {
                      type:
                        'text',
                      content:
                        challenge.message!,
                    },
                    domain:
                      certResponse.annex.domain,
                    timestamp:
                      certResponse.annex.timestamp,
                    signer:
                      certResponse.annex.signer,
                    signature:
                      certResponse.signature,
                  };
                  proofType =
                    'certificate';
                  } finally {
                    setWalletSigning(generation, false);
                  }
                };

              // Native VeChain certificates remain the single DAppKit proof.
              // A failed certificate cannot be repaired by labeling another
              // VeChainKit/DAppKit certificate as an EIP-191 message signature.
              failureStage = 'AUTH_WALLET_SIGNATURE';
              await signCertificateProof();
            } else {
              failureStage = 'AUTH_WALLET_SIGNATURE';
              // The signature prompt belongs to the wallet SDK, not to our
              // AbortController. Promise.race against a 45s timeout would
              // abandon the in-flight prompt and release our global signing
              // lock while the wallet could still finish it later.
              // WalletSessionGate already shows the non-terminal "slow"
              // state after 45s, while confirmed disconnect is the escape.
              // Keep the lock until the original prompt settles.
              assertWalletUnchanged(true);
              const { signMessage } = providerRef.current;
              setWalletSigning(generation, true);
              try {
                signature = await signMessage(
                  challenge.message,
                );
              } finally {
                setWalletSigning(generation, false);
              }
              assertStillCurrent();
              proofType =
                'message';
            }

            if (
              !signature ||
              !proofType
            ) {
              throw new Error(
                'Wallet verification proof was not returned.',
              );
            }

            assertStillCurrent();

            failureStage = 'AUTH_SERVER_VERIFICATION';
            assertWalletUnchanged();
            const verifyCurrentProof =
              async () => {
                return submitWalletProofOnce({
                  wallet: walletAddress,
                  readSession: async () => {
                    const response = await fetchWithin(10_000, '/api/auth/session', {
                      method: 'GET', cache: 'no-store', credentials: 'include', signal: controller.signal,
                    });
                    if (!response.ok) throw new WalletProofDeliveryInterrupted();
                    return readJson<SessionResponse>(response);
                  },
                  assertCurrent: () => {
                    assertStillCurrent();
                    assertWalletUnchanged();
                  },
                  send: async () => {
                    const response = await fetchWithin(30_000,
                      '/api/auth/verify',
                      {
                        method: 'POST',
                        credentials: 'include',
                        headers: {
                          'Content-Type':
                            'application/json',
                        },
                        body: JSON.stringify({
                          walletAddress,
                          nonce:
                            challenge.nonce,
                          signature,
                          proofType,
                          certificate,
                        }),
                        signal:
                          controller.signal,
                      },
                      ).catch((error: unknown) => {
                      if (controller.signal.aborted || !(error instanceof TypeError || (error instanceof Error && error.name === 'AbortError'))) throw error;
                      throw new WalletProofDeliveryInterrupted();
                    });
                    const body = await readJson<VerifyResponse>(response).catch((error: unknown) => {
                      if (controller.signal.aborted) throw error;
                      if ((error instanceof Error && error.name === 'AbortError') || response.ok) throw new WalletProofDeliveryInterrupted();
                      throw new WalletAuthenticationFailure(
                        'Invalid wallet verification response.', 'AUTH_VERIFY_RESPONSE',
                      );
                    });
                    assertStillCurrent();
                    assertWalletUnchanged();
                    return { response, body };
                  },
                });
              };

            const verification =
              await verifyCurrentProof();

            if (verification === null) return;
            // DAppKit's useSignMessage() returns another VeChain certificate
            // for VeWorld, not an EIP-191 signature. It cannot be used as an
            // alternate message proof, and labeling it that way rejects the
            // wrong recovered signer. EIP-712 was also disabled previously
            // after real-world typed-signer mismatches: do not silently
            // reintroduce that known failure path as a fallback.
            //
            // Surface the original server-verified denial and its reference
            // code so the user can explicitly reconnect the wallet. Do not
            // spawn another incompatible wallet signing prompt or weaken
            // the one-time challenge and session issuance requirements.
            const verifyResponse =
              verification.response;
            const verified =
              verification.body;

            if (
              !verifyResponse.ok ||
              verified.walletAddress
                ?.toLowerCase() !==
                walletAddress
            ) {
              const code =
                verified.code === 'RATE_LIMITED'
                  ? 'AUTH_RATE_LIMITED'
                  : verified.code === 'RATE_LIMIT_UNAVAILABLE'
                    ? 'AUTH_RATE_LIMIT_UNAVAILABLE'
                    : typeof verified.code === 'string' &&
                        /^AUTH_[A-Z0-9_]{1,80}$/.test(verified.code)
                      ? verified.code
                      : 'AUTH_SERVER_VERIFICATION';
              const referenceId =
                typeof verified.referenceId === 'string' &&
                /^[0-9a-f]{16}$/.test(verified.referenceId)
                  ? verified.referenceId
                  : null;
              throw new WalletAuthenticationFailure(
                verified.error || 'Wallet verification failed.',
                code,
                referenceId,
              );
            }

            // Do not claim the wallet is verified until the browser actually
            // returns the newly issued persistent cookie. This catches cookie
            // storage problems immediately instead of surprising the user with
            // another phone signature after the next refresh.
            failureStage = 'AUTH_SESSION_PERSISTENCE';
            const persistedSession =
              await readCurrentSession();

            assertStillCurrent();

            assertWalletUnchanged();
            if (
              persistedSession.authenticated !== true ||
              persistedSession.walletAddress
                ?.toLowerCase() !==
                walletAddress
            ) {
              throw new Error(
                'The browser did not retain the VeInvite wallet session. Please allow site cookies and try once more.',
              );
            }
          } finally {
            setIsAuthenticating(false);
          }
        })();

        setActiveWalletAuthentication({
          walletAddress,
          promise: run,
          cancel: () => {
            controller.abort();
          },
          generation,
        });

        try {
          await run;
          assertStillCurrent();
          window.dispatchEvent(
            new Event(
              USAGE_ANALYTICS_WALLET_AUTH_EVENT,
            ),
          );
          reportProductAnalyticsEvent({
            eventName: 'wallet_auth_succeeded',
            outcome: 'success',
            // Record only the type of entry route; never the raw invite key.
            flowKey: walletAuthAnalyticsFlow(),
          });
        } catch (error) {
          if (!controller.signal.aborted && failureStage !== 'AUTH_WALLET_SIGNATURE' &&
              error instanceof Error && error.name === 'AbortError') {
            error = new Error('VeInvite did not answer in time. Please try again.');
          }
          if (isCancelledAuthentication(error, failureStage)) {
            // Cancellation is not a failed proof and must not be counted as
            // a security rejection. Still tell the user which action occurred.
            throw new WalletAuthenticationFailure(
              error instanceof Error
                ? error.message
                : 'Wallet verification was cancelled.',
              'AUTH_WALLET_REQUEST_CANCELLED',
            );
          }

          if (error instanceof WalletProofDeliveryInterrupted) {
            error = new WalletAuthenticationFailure(error.message, 'AUTH_VERIFY_TRANSPORT');
          }
          if (failureStage === 'AUTH_SERVER_VERIFICATION') {
            const reason = walletVerificationDiagnostic(
              error instanceof WalletAuthenticationFailure ? error.code : failureStage,
            );
            Sentry.captureMessage('VeInvite wallet verification did not complete', {
              level: 'warning',
              tags: { area: 'wallet_auth', phase: 'verification', reason },
            });
          }

          // Stable, non-identifying client diagnostics distinguish a
          // failed initial GET from a post-signature cookie confirmation.
          // The existing analytics "wallet_session" allowlist and schema
          // intentionally remain unchanged. Never send a wallet address,
          // raw error, proof, challenge, session cookie or invite URL.
          const sessionFailurePhase =
            failureStage === 'AUTH_SESSION_CHECK'
              ? 'precheck'
              : failureStage === 'AUTH_SESSION_PERSISTENCE'
                ? 'cookie_persistence'
                : null;
          if (sessionFailurePhase) {
            Sentry.captureMessage(
              sessionFailurePhase === 'precheck'
                ? 'VeInvite wallet session precheck failed'
                : 'VeInvite wallet cookie persistence check failed',
              {
                level: 'warning',
                tags: {
                  area: 'wallet_auth',
                  phase: sessionFailurePhase,
                },
              },
            );
          }

          reportProductAnalyticsEvent({
            eventName: 'wallet_auth_failed',
            outcome: 'failure',
            // Strictly bucket known stages: no error messages, wallet addresses,
            // challenge values, signatures, or referral keys enter analytics.
            failureCode: walletAuthFailureBucket({
              code: error instanceof WalletAuthenticationFailure
                ? error.code
                : failureStage,
              stage: failureStage,
              message: error instanceof Error ? error.message : undefined,
            }),
            flowKey: walletAuthAnalyticsFlow(),
          });

          throw error instanceof WalletAuthenticationFailure
            ? error
            : new WalletAuthenticationFailure(
                error instanceof Error
                  ? error.message
                  : 'Wallet verification failed.',
                failureStage === 'AUTH_SESSION_CHECK'
                  ? 'AUTH_SESSION_PRECHECK_FAILED'
                  : failureStage === 'AUTH_SESSION_PERSISTENCE'
                    ? 'AUTH_SESSION_COOKIE_PERSISTENCE_FAILED'
                    : failureStage,
              );
        } finally {
          clearActiveWalletAuthentication(run);
        }
      },
      [],
    );

  const clearWalletSession =
    useCallback(
      async () => {
        const connectedWallet =
          account?.address
            ?.trim()
            .toLowerCase() ?? null;

        // Only an explicit connected-wallet action may clear a session.
        // SDK provider gaps during refresh or WebView resume are not logout.
        if (
          !connectedWallet ||
          !WALLET_PATTERN.test(connectedWallet)
        ) {
          return;
        }

        // This is intentionally browser-global. A disconnect action can be
        // initiated from WalletControl while WalletSessionGate owns the active
        // signature request, and both must cancel the same proof flow.
        const current =
          cancelActiveWalletAuthentication();

        const clearServerSession = async () => {
          let lastError: unknown;

          for (
            let index = 0;
            index < SESSION_CLEAR_RETRY_DELAYS_MS.length;
            index += 1
          ) {
            const delay =
              SESSION_CLEAR_RETRY_DELAYS_MS[index];
            if (delay > 0) {
              await wait(delay);
            }

            try {
              const response = await fetch(
                '/api/auth/session',
                {
                  method: 'DELETE',
                  credentials: 'include',
                },
              );

              if (response.ok) {
                return;
              }

              lastError = new Error(
                `Could not clear wallet verification (${response.status}).`,
              );
            } catch (error) {
              lastError = error;
            }
          }

          throw (
            lastError ??
            new Error(
              'Could not clear wallet verification.',
            )
          );
        };

        let firstClearError: unknown;

        try {
          await clearServerSession();
        } catch (error) {
          firstClearError = error;
        }

        if (current) {
          // Do not let a frozen wallet prompt freeze the disconnect button. Give
          // an already-finishing verification a short bounded window, then
          // clear the cookie once more. This final clear is authoritative and
          // covers a verify request that was already in flight when cancellation
          // started.
          try {
            await Promise.race([
              current.promise.catch(
                () => undefined,
              ),
              wait(
                CANCEL_SETTLE_TIMEOUT_MS,
              ),
            ]);
          } catch {
            // The final session clear below is authoritative.
          }

          await clearServerSession();
        } else if (firstClearError) {
          throw firstClearError;
        }

        // This event means the browser session is now actually gone. Emitting it
        // only after the authoritative server DELETE succeeds keeps the wallet
        // gate, startup bootstrap marker and persistent cookie consistent.
        window.dispatchEvent(
          new Event(
            'veinvite-wallet-session-cleared',
          ),
        );
      },
      [account?.address],
    );

  return {
    ensureWalletSession,
    clearWalletSession,
    isAuthenticating,
  };
}
