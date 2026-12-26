export function requestInviteWalletSessionRecovery(): void {
  window.dispatchEvent(new Event('veinvite-wallet-session-invalid'));
}

export { nodeWallet as shortInviteWalletAddress } from './networkAppViewHelpers';

/** Screen titles carry no final full stop, whichever message they come from. */
export function withoutFinalStop(title: string): string {
  return title.trim().replace(/[.。।۔]$/u, '');
}
