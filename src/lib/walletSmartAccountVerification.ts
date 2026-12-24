import { Blake2b256, Certificate } from '@vechain/sdk-core';
import { hashMessage, recoverAddress } from 'ethers';

import type { WalletCertificate } from './walletCertificateVerification';

// VeWorld social-login ("smart") wallets report a smart-account contract as the
// certificate signer, but a contract holds no private key. VeWorld instead asks
// the account owner's key to sign the certificate hash with personal_sign
// (EIP-191). Such a proof can never recover to the claimed address, so
// ownership has to be confirmed on chain.
//
// Call this only after verifyVeWorldCertificate has accepted the payload,
// claimed signer, domain and timestamp and rejected only the direct signature.

export type SmartAccountOwnershipReader = {
  // Account address the official factory assigns to this owner. It is
  // deterministic, so it is also known before the account is deployed.
  getAccountAddress: (owner: string) => Promise<string>;
  isDeployed: (account: string) => Promise<boolean>;
  getOwner: (account: string) => Promise<string>;
};

export function recoverSmartAccountOwnerCandidates(
  certificate: WalletCertificate,
): string[] {
  const signature = certificate.signature ?? '';

  // personal_sign always yields an Ethereum recovery byte. A native VeChain
  // signature (0/1) is never reinterpreted here.
  if (!/^0x[0-9a-f]{128}(1b|1c)$/i.test(signature)) {
    return [];
  }

  try {
    const hash = Blake2b256.of(
      Certificate.of({
        purpose: certificate.purpose!,
        payload: {
          type: certificate.payload!.type!,
          content: certificate.payload!.content!,
        },
        domain: certificate.domain!,
        timestamp: certificate.timestamp!,
        signer: certificate.signer!,
      }).encode(),
    );

    // Signers read the hex parameter of personal_sign either as raw bytes
    // (the standard) or as literal text. Both commit to this certificate only.
    return [
      ...new Set(
        [hash.bytes, hash.toString()].map((message) =>
          recoverAddress(hashMessage(message), signature).toLowerCase(),
        ),
      ),
    ];
  } catch {
    return [];
  }
}

// Throws when the chain cannot be read; the caller must not treat that as
// either a valid or an invalid proof.
export async function verifySmartAccountCertificate({
  certificate,
  walletAddress,
  reader,
}: {
  certificate: WalletCertificate;
  walletAddress: string;
  reader: SmartAccountOwnershipReader;
}): Promise<boolean> {
  const account = walletAddress.toLowerCase();

  for (const owner of recoverSmartAccountOwnerCandidates(certificate)) {
    const assigned = await reader.getAccountAddress(owner);
    if (assigned.toLowerCase() !== account) continue;

    // Before deployment the factory address is the only authority. Afterwards
    // ownership can be transferred, so the current owner must also match.
    if (!(await reader.isDeployed(account))) return true;
    return (await reader.getOwner(account)).toLowerCase() === owner;
  }

  return false;
}
