'use client';

import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { InviteRecord } from '@/lib/types';
import { readHomeInviteResponse } from '@/lib/homeInviteClientRead';
import { takeEarlyHomeReads } from '@/lib/homeStartupPrefetch';
import type { ReferralLinkRecord } from '@/lib/referralLinks';
import type { TransientFeedbackKind } from '@/components/TransientSnackbar';
import { sameWallet, writeCachedReferralLink } from '@/lib/homeClientHelpers';

type SetState<T> = Dispatch<SetStateAction<T>>;

// Keep network retries out of HomeClient's rendering/claim logic. This hook
// never changes verification, restriction, wallet identity or settlement.
export function useHomeStartupLoader({
  wallet, copy: t, activeWalletRef,
  setInvites, setInvitesReady, setInvitesFailed,
  setReferralLink, setReferralLinkVerified, setReferralLinkFailed,
  invitesReady, referralLinkVerified, invitesFailed, referralLinkFailed,
  showFeedback,
}: {
  wallet: string | null;
  copy: { loadError: string; createError: string; genericError: string };
  activeWalletRef: MutableRefObject<string | null>;
  setInvites: SetState<InviteRecord[]>;
  setInvitesReady: SetState<boolean>;
  setInvitesFailed: SetState<boolean>;
  setReferralLink: SetState<ReferralLinkRecord | null>;
  setReferralLinkVerified: SetState<boolean>;
  setReferralLinkFailed: SetState<boolean>;
  invitesReady: boolean;
  referralLinkVerified: boolean;
  invitesFailed: boolean;
  referralLinkFailed: boolean;
  showFeedback: (kind: TransientFeedbackKind, message: string) => void;
}) {
  const copyRef = useRef(t);
  copyRef.current = t;
  const lastVerifiedLinkRef = useRef<{ wallet: string; at: number } | null>(null);
  const linkEpochRef = useRef(0);
  const requestGenerationRef = useRef(0);
  const activeRequestRef = useRef<number | null>(null);
  const deferredQuietRefreshRef = useRef(false);
  // Silent polling cannot supersede the wallet's authoritative first read.
  const homeReadyRef = useRef(invitesReady && referralLinkVerified);
  homeReadyRef.current = invitesReady && referralLinkVerified;
  const startupRetryAttemptsRef = useRef(0);
  const startupRetryAllowedRef = useRef(true);
  useEffect(() => {
    startupRetryAttemptsRef.current = 0;
    startupRetryAllowedRef.current = true;
    deferredQuietRefreshRef.current = false;
    lastVerifiedLinkRef.current = null;
    linkEpochRef.current += 1;
  }, [wallet]);
  useEffect(() => {
    const clear = () => { lastVerifiedLinkRef.current = null; linkEpochRef.current += 1; };
    const events = ['veinvite-wallet-session-cleared', 'veinvite-wallet-session-invalid', 'veinvite-wallet-session-ready', 'wallet_disconnected'];
    for (const event of events) window.addEventListener(event, clear);
    return () => { for (const event of events) window.removeEventListener(event, clear); };
  }, []);

  const load = useCallback(async (quiet = false, manualRetry = false, passive = false): Promise<boolean> => {
    const t = copyRef.current;
    if (!wallet) return false;
    // Wallet changes are visible to HomeClient's render-time ref before
    // passive cleanup; stale callbacks may not start reads for another wallet.
    if (!sameWallet(activeWalletRef.current, wallet)) return false;
    if (quiet && !homeReadyRef.current) return false;
    if (quiet && activeRequestRef.current !== null) {
      // One queued refresh covers all overlapping polls and claim updates.
      deferredQuietRefreshRef.current = true;
      return false;
    }
    const requestWallet = wallet;
    // Concurrent Home refreshes can resolve out of order. The newest
    // request alone may publish state for this wallet.
    const requestGeneration = ++requestGenerationRef.current;
    activeRequestRef.current = requestGeneration;
    let invitesSucceeded = false;
    let linkSucceeded = false;
    const isCurrentRequest = () =>
      sameWallet(activeWalletRef.current, requestWallet) &&
      requestGenerationRef.current === requestGeneration;

    if (manualRetry) {
      // User-initiated recovery gets a fresh bounded retry budget. Automatic
      // retries still never override 401/403/429 authorization decisions.
      startupRetryAttemptsRef.current = 0;
      startupRetryAllowedRef.current = true;
      setInvitesFailed(false);
      setReferralLinkFailed(false);
    }

    // The authorization failure latch is only rearmed when the wallet changes.
    // A transient automatic retry must never undo a 401/403/429 decision.

    try {
      // A stalled Supabase request must settle before the global 18-second
      // Home startup watchdog expires. Both reads are recoverable and the
      // permanent referral-link ensure endpoint is idempotent.
      const verified = lastVerifiedLinkRef.current;
      const linkEpoch = linkEpochRef.current;
      // Preserve minute-scale link verification; only extra passive reads
      // may reuse a recently verified link for the same wallet.
      const reuseLink = quiet && passive && !manualRetry &&
        verified !== null && sameWallet(verified.wallet, requestWallet) &&
        Date.now() - verified.at < 30_000;
      const readInvites = () =>
        readHomeInviteResponse(requestWallet, quiet && passive && !manualRetry);
      const ensureLink = () => fetch('/api/referral-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviterAddress: requestWallet }),
        signal: AbortSignal.timeout(10_000),
      });
      // The first load may already be on its way (see homeStartupPrefetch).
      const early = quiet || manualRetry ? null : takeEarlyHomeReads(requestWallet);
      const [inviteResult, linkResult] = await Promise.allSettled([
        early ? early.invites.then((response) => response ?? readInvites()) : readInvites(),
        reuseLink ? Promise.resolve(null)
          : early ? early.link.then((response) => response ?? ensureLink()) : ensureLink(),
      ]);

      if (!isCurrentRequest()) return false;

      if (inviteResult.status === 'rejected') {
        if (!quiet) {
          setInvitesReady(false);
          setInvitesFailed(true);
          showFeedback('error', t.loadError);
        }
      } else {
        try {
          const inviteResponse = inviteResult.value;
          const inviteData = (await inviteResponse.json()) as {
            invites?: InviteRecord[];
            error?: string;
          };
          if (!inviteResponse.ok) {
            if (inviteResponse.status < 500) {
              startupRetryAllowedRef.current = false;
            }
            throw new Error(inviteData.error ?? t.loadError);
          }
          if (!isCurrentRequest()) return false;
          setInvites(inviteData.invites ?? []);
          setInvitesReady(true);
          setInvitesFailed(false);
          invitesSucceeded = true;
        } catch (error) {
          if (!quiet && isCurrentRequest()) {
            setInvitesReady(false);
            setInvitesFailed(true);
            showFeedback(
              'error',
              error instanceof Error ? error.message : t.loadError,
            );
          }
        }
      }

      if (!isCurrentRequest()) return false;
      if (!invitesSucceeded) lastVerifiedLinkRef.current = null;
      if (linkResult.status === 'fulfilled' && linkResult.value === null) {
        return invitesSucceeded && linkEpochRef.current === linkEpoch && isCurrentRequest();
      }
      if (linkResult.status === 'rejected') {
        lastVerifiedLinkRef.current = null;
        if (!quiet) {
          setReferralLinkVerified(false);
          setReferralLinkFailed(true);
          showFeedback('error', t.createError);
        }
        return false;
      }

      try {
        const linkResponse = linkResult.value;
        if (!linkResponse) return false;
        const linkData = (await linkResponse.json()) as {
          referralLink?: ReferralLinkRecord | null;
          error?: string;
        };
        if (!linkResponse.ok || !linkData.referralLink) {
          if (linkResponse.status < 500) {
            startupRetryAllowedRef.current = false;
          }
          throw new Error(linkData.error ?? t.createError);
        }
        if (!isCurrentRequest()) return false;

        setReferralLink(linkData.referralLink);
        setReferralLinkVerified(true);
        setReferralLinkFailed(false);
        writeCachedReferralLink(requestWallet, linkData.referralLink);
        if (invitesSucceeded && linkEpochRef.current === linkEpoch) lastVerifiedLinkRef.current = { wallet: requestWallet, at: Date.now() };
        linkSucceeded = true;
      } catch (error) {
        if (isCurrentRequest()) lastVerifiedLinkRef.current = null;
        if (!quiet && isCurrentRequest()) {
          setReferralLinkVerified(false);
          setReferralLinkFailed(true);
          showFeedback(
            'error',
            error instanceof Error ? error.message : t.createError,
          );
        }
      }
    } catch (error) {
      if (!quiet && isCurrentRequest()) {
        setInvitesReady(false);
        setInvitesFailed(true);
        setReferralLinkVerified(false);
        setReferralLinkFailed(true);
        showFeedback(
          'error',
          error instanceof Error ? error.message : t.genericError,
        );
      }
    } finally {
      if (activeRequestRef.current === requestGeneration) {
        activeRequestRef.current = null;
        if (deferredQuietRefreshRef.current) {
          deferredQuietRefreshRef.current = false;
          if (homeReadyRef.current && sameWallet(activeWalletRef.current, requestWallet)) {
            // Schedule after the current Promise settles. All background
            // callers coalesce into one wallet-scoped recovery read.
            window.setTimeout(() => {
              if (sameWallet(activeWalletRef.current, requestWallet)) {
                window.dispatchEvent(new Event('veinvite-home-data-refresh-requested'));
              }
            }, 0);
          }
        }
      }
    }
    return invitesSucceeded && linkSucceeded && isCurrentRequest();
  }, [wallet, showFeedback]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!wallet) return;
    if (invitesReady && referralLinkVerified) {
      startupRetryAttemptsRef.current = 0;
      return;
    }
    if (
      (!invitesFailed && !referralLinkFailed) ||
      !startupRetryAllowedRef.current ||
      startupRetryAttemptsRef.current >= 3
    ) {
      return;
    }

    // A cold database read or brief transport failure must not strand Home
    // behind a full-page Retry. Preserve both server-side ownership gates.
    // The POST endpoint is an idempotent "ensure" (existing permanent link
    // is returned rather than creating a new one).
    const retryDelays = [650, 1500, 3000] as const;
    const retryDelay = retryDelays[startupRetryAttemptsRef.current];
    const timer = window.setTimeout(() => {
      startupRetryAttemptsRef.current += 1;
      // Re-publish loading while the next attempt is in flight; only terminal
      // errors or exhausted retries may return the startup failure surface.
      setInvitesFailed(false);
      setReferralLinkFailed(false);
      void load();
    }, retryDelay);

    return () => window.clearTimeout(timer);
  }, [
    wallet, invitesReady, referralLinkVerified, invitesFailed,
    referralLinkFailed, load,
  ]);

  return load;
}
