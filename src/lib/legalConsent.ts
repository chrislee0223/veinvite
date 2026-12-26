export const CURRENT_TERMS_VERSION = 1;
// The Terms change with the five-level round rewards, so every wallet is asked
// once more when those rewards are switched on, and not before.
export const FIVE_LEVEL_TERMS_VERSION = 2;

export const termsVersion = (fiveLevel: boolean): number =>
  fiveLevel ? FIVE_LEVEL_TERMS_VERSION : CURRENT_TERMS_VERSION;

// Privacy v3 (September 6, 2026) updates the anonymous analytics retention
// disclosure: raw usage/product analytics may remain in the active database for
// up to 365 days and older raw analytics may move to a verified protected
// archive before active-database cleanup. Keep Privacy versioning independent
// from Terms so previously accepted wallets are asked to review this material
// data-retention change while their earlier consent records remain preserved.
//
// The September 7 Security Client text is a transparency clarification of the
// security / anti-abuse processing purpose and retention language already in
// Privacy v3. It documents the pseudonymous browser-client relationship, its
// review-only role and its 365-day technical-evidence cleanup; it does not add a
// new consent purpose or force already-accepted wallets through another gate.
export const CURRENT_PRIVACY_VERSION = 3;

export const LEGAL_CONSENT_INTENT =
  'ACCEPT_CURRENT_LEGAL_DOCUMENTS';

export const LEGACY_LEGAL_STORAGE_KEY =
  'vechain-kit-legal-documents';

export type LegalConsentSource =
  | 'ui'
  | 'legacy-local-storage';

export type InitialLegalConsentStatus =
  | 'accepted'
  | 'missing'
  | null;
