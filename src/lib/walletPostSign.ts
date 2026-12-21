// One signed request per challenge. An interrupted response can leave a
// valid HttpOnly cookie, but only an independent session GET can establish it.
type SessionCheck = { authenticated?: boolean; walletAddress?: string };

export async function submitWalletProofOnce<T>({
  send, readSession, wallet, assertCurrent,
}: {
  send: () => Promise<T>;
  readSession: () => Promise<SessionCheck>;
  wallet: string;
  assertCurrent: () => void;
}): Promise<T | null> {
  try {
    return await send();
  } catch (error) {
    assertCurrent();
    // Only the transport wrapper below reports an ambiguous delivery.
    // A server refusal, timeout on the signing prompt or cancellation is final.
    if (!(error instanceof WalletProofDeliveryInterrupted)) throw error;
    const session = await readSession();
    assertCurrent();
    if (session.authenticated !== true ||
        session.walletAddress?.toLowerCase() !== wallet) throw error;
    return null; // already authenticated by the server for this exact wallet
  }
}

export class WalletProofDeliveryInterrupted extends Error {
  constructor() {
    super('The wallet verification response was interrupted.');
  }
}

export function walletVerificationDiagnostic(code: string) {
  switch (code) {
    case 'AUTH_CERTIFICATE_SIGNER_MISMATCH':
    case 'AUTH_MESSAGE_SIGNER_MISMATCH':
    case 'AUTH_TYPED_SIGNER_MISMATCH':
    case 'AUTH_CERTIFICATE_SIGNER_INVALID':
      return 'signer_mismatch';
    case 'AUTH_CERTIFICATE_DOMAIN_MISMATCH': return 'domain';
    case 'AUTH_CERTIFICATE_TIMESTAMP_INVALID': return 'timestamp';
    case 'AUTH_CERTIFICATE_SIGNATURE_INVALID': return 'certificate';
    case 'AUTH_VERIFY_TRANSPORT': return 'transport';
    case 'AUTH_VERIFY_RESPONSE': return 'response';
    case 'AUTH_VERIFY_WALLET_CHANGED': return 'account_changed';
    case 'AUTH_RATE_LIMITED':
    case 'AUTH_RATE_LIMIT_UNAVAILABLE': return 'rate_limit';
    default: return 'other_verification';
  }
}
