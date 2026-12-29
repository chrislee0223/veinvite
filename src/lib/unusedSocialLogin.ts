/**
 * Stands in for @privy-io/react-auth (see next.config.mjs).
 *
 * VeChain Kit always loads and starts Privy, its Google, Apple, email and
 * passkey login, even when an app does not offer it. VeInvite signs people in
 * with VeWorld and WalletConnect only (VeChainProvider), so every phone was
 * downloading that login, and waiting for its server, for nothing. Here it is
 * simply "ready, and nobody is logged in with it".
 *
 * To offer a social login one day, remove the alias in next.config.mjs first.
 * tests/unused-login-parts.test.mjs fails if either side changes.
 */
import type { ReactNode } from 'react';

async function notOffered(): Promise<never> {
  throw new Error('Social login is not offered in VeInvite.');
}

async function nothingToLogOut(): Promise<void> {}

// One object each, so that hooks depending on them do not run again.
const PRIVY = {
  ready: true,
  authenticated: false,
  user: null,
  login: notOffered,
  logout: nothingToLogOut,
  signMessage: notOffered,
  signTypedData: notOffered,
  exportWallet: notOffered,
  linkPasskey: notOffered,
};
const OAUTH = { loading: false, state: { status: 'initial' }, initOAuth: notOffered };
const EMAIL = {
  state: { status: 'initial' },
  sendCode: notOffered,
  loginWithCode: notOffered,
};
const PASSKEY = { state: { status: 'initial' }, loginWithPasskey: notOffered };
const CREATE_WALLET = { createWallet: notOffered };
const MFA = { showMfaEnrollmentModal: notOffered };
const RECOVERY = { setWalletRecovery: notOffered };

export function PrivyProvider({ children }: { children: ReactNode }) {
  return children;
}
export const usePrivy = () => PRIVY;
export const useLoginWithOAuth = () => OAUTH;
export const useLoginWithEmail = () => EMAIL;
export const useLoginWithPasskey = () => PASSKEY;
export const useCreateWallet = () => CREATE_WALLET;
export const useMfaEnrollment = () => MFA;
export const useSetWalletRecovery = () => RECOVERY;
