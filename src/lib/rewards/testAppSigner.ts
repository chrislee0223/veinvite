import 'server-only';
import {createHmac} from 'node:crypto';
import {Address, Hex} from '@vechain/sdk-core';
import {rehearsalNetwork} from './multilevelPreviewConfig';

/**
 * Test app branch only. The payer wallet is derived inside the server from the test database secret, so its key is
 * never typed, copied or stored. It pays test coins only after the test app's admin adds its address on chain.
 */
export function prepareTestAppSigner(): string | null {
  const seed = process.env.SUPABASE_SECRET_KEY?.trim() ?? '';
  if (process.env.VERCEL_ENV !== 'preview' || rehearsalNetwork() !== 'testnet-staging' ||
      !(seed.startsWith('sb_secret_') || seed.startsWith('eyJ'))) return null;
  const key = '0x' + createHmac('sha256', seed).update('veinvite-test-app-payer-v1').digest('hex');
  const address = Address.ofPrivateKey(Hex.of(key).bytes).toString().toLowerCase();
  process.env.VEINVITE_MULTILEVEL_TESTNET_SIGNER_KEY = key;
  process.env.VEINVITE_MULTILEVEL_TESTNET_SIGNER_ADDRESS = address;
  return address;
}
