import 'server-only';

export function previewClaimNetwork() {
  const network = process.env.VECHAIN_NETWORK;
  if (process.env.VERCEL_ENV === 'preview' &&
      process.env.VEINVITE_MULTILEVEL_PREVIEW_SETTLEMENT_REHEARSAL_ENABLED === 'true' &&
      process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://bpppslplhmppxzvdkwxs.supabase.co' &&
      (network === 'testnet' || network === 'testnet-staging')) return network;
  return null;
}
