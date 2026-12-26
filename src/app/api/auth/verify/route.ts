import {
  createHash,
  randomBytes,
} from 'node:crypto';

import {
  NextRequest,
  NextResponse,
} from 'next/server';
import {
  verifyMessage,
  verifyTypedData,
} from 'ethers';

import {
  enforceRateLimits,
  getClientIpSubject,
} from '@/lib/rateLimitServer';
import {
  normalizeAddress,
} from '@/lib/serverStore';
import {
  isWalletVerifyRequestBody,
  type WalletVerifyRequestBody,
} from '@/lib/walletAuthRequestValidation';
import {
  supabaseAdmin,
} from '@/lib/supabaseServer';
import {
  getVeBetterNetworkConfig,
} from '@/lib/vebetter/network';
import {
  buildWalletAuthTypedData,
} from '@/lib/walletAuthTypedData';
import { walletVerifyFailureCodeForMessage } from '@/lib/walletAuthFailureCodes';
import { walletChallengeTraceId } from '@/lib/walletChallengeTrace';
import { diagnoseVeWorldCertificateSignature, verifyVeWorldCertificate, type WalletCertificate } from '@/lib/walletCertificateVerification';
import { verifySmartAccountCertificate } from '@/lib/walletSmartAccountVerification';
import { createSmartAccountOwnershipReader } from '@/lib/walletSmartAccountReader';
import {
  LEGACY_WALLET_SESSION_COOKIE_NAME,
  WALLET_SESSION_COOKIE_NAME,
} from '@/lib/walletAuthServer';

const SESSION_LIFETIME_DAYS = 30;
const SESSION_LIFETIME_SECONDS =
  SESSION_LIFETIME_DAYS * 24 * 60 * 60;
const VERIFY_IP_LIMIT = 30;
const VERIFY_IP_WINDOW_SECONDS = 60;
const VERIFY_WALLET_LIMIT = 10;
const VERIFY_WALLET_WINDOW_SECONDS = 5 * 60;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;

type WalletChallengeRow = {
  id: number;
  wallet_address: string;
  nonce: string;
  expires_at: string;
  used_at: string | null;
  message: string | null;
  origin: string | null;
  network: string | null;
};

function isValidWalletAddress(
  address: string,
) {
  return /^0x[0-9a-f]{40}$/.test(
    address,
  );
}

function isValidNonce(
  nonce: string,
) {
  return /^[0-9a-f]{64}$/.test(
    nonce,
  );
}

function hashSessionToken(
  token: string,
) {
  return createHash('sha256')
    .update(token)
    .digest('hex');
}

type WalletVerificationDiagnostic = {
  proofHexChars: number;
  proofHasHexPrefix: boolean;
  proofIsHex: boolean;
  timestampSafeInteger: boolean;
  domainPresent: boolean;
  signerPresent: boolean;
  recoveryByteFormat: 'vechain' | 'evm_legacy' | 'unsupported' | 'malformed';
  recoveredSignerMatchesClaimed: boolean | null;
};

function certificateVerificationDiagnostic(
  certificate: WalletCertificate,
): WalletVerificationDiagnostic {
  const proof =
    certificate.signature?.trim() ?? '';
  const proofWithoutPrefix =
    proof.startsWith('0x')
      ? proof.slice(2)
      : proof;

  return {
    proofHexChars:
      proofWithoutPrefix.length,
    proofHasHexPrefix:
      proof.startsWith('0x'),
    proofIsHex:
      /^[0-9a-f]+$/iu.test(
        proofWithoutPrefix,
      ),
    timestampSafeInteger:
      Number.isSafeInteger(
        certificate.timestamp,
      ),
    domainPresent:
      Boolean(
        certificate.domain?.trim(),
      ),
    signerPresent:
      Boolean(
        certificate.signer?.trim(),
      ),
    // Boolean-only, privacy-safe classification; never log the signer,
    // recovered address, challenge or raw certificate material.
    ...diagnoseVeWorldCertificateSignature(certificate),
  };
}

function jsonError(
  message: string,
  status: number,
  diagnostic?: WalletVerificationDiagnostic,
  challengeTraceId?: string,
) {
  const code = walletVerifyFailureCodeForMessage(message);
  const referenceId = randomBytes(8).toString('hex');

  // This is intentionally the only denial log: no proof material or user
  // identifier is present. Reference IDs are fresh per failed response.
  console.warn('Wallet verification denied.', {
    code,
    status,
    referenceId,
    ...(diagnostic
      ? { diagnostic }
      : {}),
    ...(challengeTraceId
      ? { challengeTraceId }
      : {}),
  });

  return NextResponse.json(
    { error: message, code, referenceId },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}


export async function POST(
  request: NextRequest,
) {
  const clientIp =
    getClientIpSubject(request);
  const ipRateLimitResponse =
    await enforceRateLimits([
      clientIp
        ? {
            scope: 'auth_verify_ip',
            subject: clientIp,
            limit: VERIFY_IP_LIMIT,
            windowSeconds:
              VERIFY_IP_WINDOW_SECONDS,
          }
        : null,
    ]);

  if (ipRateLimitResponse) {
    return ipRateLimitResponse;
  }

  let rawBody: unknown;

  try {
    rawBody = await request.json();
  } catch {
    return jsonError(
      'Invalid JSON body.',
      400,
    );
  }

  // Parsed JSON may be null, an array, or contain a malformed certificate.
  // Validate nested runtime types before normalization, SQL or SDK crypto.
  if (!isWalletVerifyRequestBody(rawBody)) {
    return jsonError(
      'Invalid wallet authentication request.',
      400,
    );
  }

  const body: WalletVerifyRequestBody = rawBody;

  if (
    !body.walletAddress ||
    !body.nonce ||
    (!body.signature &&
      !body.certificate?.signature)
  ) {
    return jsonError(
      'walletAddress, nonce, and wallet proof are required.',
      400,
    );
  }

  const walletAddress =
    normalizeAddress(
      body.walletAddress,
    );
  const nonce =
    body.nonce.toLowerCase();

  if (
    !isValidWalletAddress(
      walletAddress,
    ) ||
    !isValidNonce(nonce)
  ) {
    return jsonError(
      'Invalid wallet authentication request.',
      400,
    );
  }

  const walletRateLimitResponse =
    await enforceRateLimits([
      {
        scope: 'auth_verify_wallet',
        subject: walletAddress,
        limit: VERIFY_WALLET_LIMIT,
        windowSeconds:
          VERIFY_WALLET_WINDOW_SECONDS,
      },
    ]);

  if (walletRateLimitResponse) {
    return walletRateLimitResponse;
  }

  const {
    data: challengeData,
    error: challengeError,
  } = await supabaseAdmin
    .from('wallet_auth_challenges')
    .select(`
      id,
      wallet_address,
      nonce,
      expires_at,
      used_at,
      message,
      origin,
      network
    `)
    .eq(
      'wallet_address',
      walletAddress,
    )
    .eq('nonce', nonce)
    .maybeSingle();

  if (challengeError) {
    console.error(
      'Failed to load wallet challenge:',
      challengeError,
    );

    return jsonError(
      'Failed to verify wallet.',
      500,
    );
  }

  const challenge =
    challengeData as
      | WalletChallengeRow
      | null;

  if (!challenge) {
    return jsonError(
      'Wallet verification request was not found.',
      401,
    );
  }

  // One anonymous ID per challenge links failed proofs and later success,
  // without exposing the wallet, nonce, certificate, or signature in logs.
  const challengeTraceId = walletChallengeTraceId(challenge);

  if (challenge.used_at) {
    return jsonError(
      'Wallet verification request was already used.',
      409,
      undefined,
      challengeTraceId,
    );
  }

  const now = new Date();

  if (
    new Date(
      challenge.expires_at,
    ) <= now
  ) {
    return jsonError(
      'Wallet verification request has expired.',
      401,
    );
  }

  const currentOrigin =
    request.nextUrl.origin;
  const currentNetwork =
    getVeBetterNetworkConfig().network;
  const rawCountry =
    request.headers
      .get('x-vercel-ip-country')
      ?.trim()
      .toUpperCase() ?? '';
  const trustedCountry =
    COUNTRY_PATTERN.test(rawCountry)
      ? rawCountry
      : null;

  // Legacy/reconstructed challenges are intentionally rejected. New
  // challenges store the exact signed text plus site/network binding.
  if (
    !challenge.message ||
    challenge.origin !==
      currentOrigin ||
    challenge.network !==
      currentNetwork
  ) {
    return jsonError(
      'Wallet verification request is no longer valid. Please start verification again.',
      401,
    );
  }

  const proofType =
    body.proofType ??
    (body.certificate
      ? 'certificate'
      : 'message');

  if (
    proofType !== 'typed_data' &&
    proofType !== 'certificate' &&
    proofType !== 'message'
  ) {
    return jsonError(
      'Unsupported wallet proof type.',
      400,
    );
  }

  if (proofType === 'typed_data') {
    if (body.certificate) {
      return jsonError(
        'Wallet proof types cannot be mixed.',
        400,
      );
    }

    let recoveredAddress: string;

    try {
      const typedData =
        buildWalletAuthTypedData({
          walletAddress,
          nonce: challenge.nonce,
          expiresAt:
            challenge.expires_at,
          origin:
            challenge.origin || '',
          network:
            challenge.network || '',
          message:
            challenge.message,
        });

      recoveredAddress =
        normalizeAddress(
          verifyTypedData(
            typedData.domain,
            typedData.types,
            typedData.value,
            body.signature!,
          ),
        );
    } catch {
      return jsonError(
        'Invalid typed wallet signature.',
        401,
      );
    }

    if (
      recoveredAddress !==
      walletAddress
    ) {
      return jsonError(
        'The typed signature does not match the connected wallet.',
        401,
      );
    }
  } else if (proofType === 'certificate') {
    if (!body.certificate) {
      return jsonError(
        'VeWorld certificate proof is missing.',
        400,
      );
    }

    if (
      body.signature &&
      body.certificate.signature &&
      body.signature.toLowerCase() !==
        body.certificate.signature
          .toLowerCase()
    ) {
      return jsonError(
        'Wallet proof signatures do not match.',
        401,
      );
    }

    let certificateError =
      verifyVeWorldCertificate({
        certificate:
          body.certificate,
        challenge,
        walletAddress,
        now,
      });

    // Every other certificate check has already passed at this point. A
    // VeWorld social-login wallet is a contract, so its owner's signature is
    // confirmed on chain instead of against the claimed address.
    if (
      certificateError ===
      'Invalid VeWorld certificate signature.'
    ) {
      try {
        if (
          await verifySmartAccountCertificate({
            certificate:
              body.certificate,
            walletAddress,
            reader:
              createSmartAccountOwnershipReader(),
          })
        ) {
          certificateError = null;
        }
      } catch (error) {
        console.error(
          'Failed to read smart wallet ownership:',
          error,
        );

        return jsonError(
          'Smart wallet ownership could not be checked.',
          503,
          undefined,
          challengeTraceId,
        );
      }
    }

    if (certificateError) {
      return jsonError(
        certificateError,
        401,
        certificateError ===
          'Invalid VeWorld certificate signature.'
          ? certificateVerificationDiagnostic(
              body.certificate,
            )
          : undefined,
        challengeTraceId,
      );
    }
  } else {
    if (body.certificate) {
      return jsonError(
        'Wallet proof types cannot be mixed.',
        400,
      );
    }

    let recoveredAddress: string;

    try {
      recoveredAddress =
        normalizeAddress(
          verifyMessage(
            challenge.message,
            body.signature!,
          ),
        );
    } catch {
      return jsonError(
        'Invalid wallet signature.',
        401,
      );
    }

    if (
      recoveredAddress !==
      walletAddress
    ) {
      return jsonError(
        'The signature does not match the connected wallet.',
        401,
      );
    }
  }

  console.info(
    'Wallet proof verified.',
    {
      proofType,
      challengeTraceId,
    },
  );

  const usedAt =
    now.toISOString();
  const sessionToken =
    randomBytes(32).toString('hex');
  const tokenHash =
    hashSessionToken(
      sessionToken,
    );
  const sessionExpiresAt =
    new Date(
      now.getTime() +
        SESSION_LIFETIME_SECONDS * 1000,
    );

  // Consume the verified challenge and create this browser/device session in
  // one database transaction. The database keeps a small bounded set of
  // independent sessions for the same wallet, so signing in on another device
  // does not log out an already active VeInvite session.
  const {
    data: sessionIssued,
    error: sessionIssueError,
  } = await supabaseAdmin.rpc(
    'issue_wallet_session_after_verified_challenge',
    {
      p_challenge_id:
        challenge.id,
      p_wallet_address:
        walletAddress,
      p_used_at: usedAt,
      p_token_hash: tokenHash,
      p_expires_at:
        sessionExpiresAt.toISOString(),
    },
  );

  if (sessionIssueError) {
    console.error(
      'Failed to atomically issue wallet session:',
      sessionIssueError,
    );

    return jsonError(
      'Failed to create wallet session.',
      500,
      undefined,
      challengeTraceId,
    );
  }

  if (sessionIssued !== true) {
    return jsonError(
      'Wallet verification request is no longer valid.',
      409,
      undefined,
      challengeTraceId,
    );
  }

  if (trustedCountry) {
    const { error: countrySaveError } =
      await supabaseAdmin
        .from('wallet_auth_sessions')
        .update({
          country_code: trustedCountry,
          country_source: 'TRUSTED_EDGE',
          country_observed_at: usedAt,
        })
        .eq('wallet_address', walletAddress)
        .eq('token_hash', tokenHash)
        .is('revoked_at', null);

    if (countrySaveError) {
      console.warn(
        'Failed to attach trusted country to verified wallet session:',
        countrySaveError,
      );
    }
  }

  const response =
    NextResponse.json(
      {
        walletAddress,
        expiresAt:
          sessionExpiresAt.toISOString(),
      },
      {
        status: 201,
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );

  // __Host- on production prevents Domain/path shadowing. In local/dev the
  // legacy name is retained because __Host- cookies require HTTPS + Secure.
  response.cookies.set({
    name: WALLET_SESSION_COOKIE_NAME,
    value: sessionToken,
    httpOnly: true,
    secure:
      process.env.NODE_ENV ===
      'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_LIFETIME_SECONDS,
    expires: sessionExpiresAt,
  });

  // Remove the old cookie only after the hardened replacement has been issued
  // in the same response. The next client request verifies persistence before
  // VeInvite considers the wallet session established.
  if (
    LEGACY_WALLET_SESSION_COOKIE_NAME !==
    WALLET_SESSION_COOKIE_NAME
  ) {
    response.cookies.set({
      name:
        LEGACY_WALLET_SESSION_COOKIE_NAME,
      value: '',
      httpOnly: true,
      secure:
        process.env.NODE_ENV ===
        'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
      expires: new Date(0),
    });
  }

  // A valid cryptographic proof alone is not a login. Emit success only after
  // the atomic session transaction succeeded and the cookie response is ready.
  // No wallet address, cookie, token or signature is logged.
  console.info('Wallet session issued.', {
    proofType,
    challengeTraceId,
  });

  return response;
}
