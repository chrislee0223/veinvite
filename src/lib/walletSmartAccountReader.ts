import { Address } from '@vechain/sdk-core';
import { ThorClient } from '@vechain/sdk-network';

import { getVeBetterNetworkConfig } from '@/lib/vebetter/network';
import type { SmartAccountOwnershipReader } from '@/lib/walletSmartAccountVerification';

const READ_TIMEOUT_MS = 5_000;
const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/i;

// Official VeChain social-login account factories, as used by VeWorld
// (@vechain/embedded-wallet-sdk) and VeChain Kit.
const ACCOUNT_FACTORY = {
  mainnet: '0xC06Ad8573022e2BE416CA89DA47E8c592971679A',
  testnet: '0x713b908Bcf77f3E00EFEf328E50b657a1A23AeaF',
  'testnet-staging': '0x713b908Bcf77f3E00EFEf328E50b657a1A23AeaF',
} as const;

const factoryAbi = [
  {
    inputs: [{ name: 'owner', type: 'address' }],
    name: 'getAccountAddress',
    outputs: [{ name: '', type: 'address' }],
    stateMutability: 'view',
    type: 'function',
  },
] as const;

const accountAbi = [
  {
    inputs: [],
    name: 'owner',
    outputs: [{ name: '', type: 'address' }],
    stateMutability: 'view',
    type: 'function',
  },
] as const;

async function withReadTimeout<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Smart account read timed out.')),
          READ_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function readAddress(result: readonly unknown[]): string {
  const value = String(result[0]);
  if (!ADDRESS_PATTERN.test(value)) {
    throw new Error('Smart account read returned an invalid address.');
  }
  return value;
}

export function createSmartAccountOwnershipReader(): SmartAccountOwnershipReader {
  const { network, nodeUrl } = getVeBetterNetworkConfig();
  const thor = ThorClient.at(nodeUrl);

  return {
    getAccountAddress: async (owner) =>
      readAddress(
        await withReadTimeout(
          thor.contracts
            .load(ACCOUNT_FACTORY[network], factoryAbi)
            .read.getAccountAddress(owner),
        ),
      ),
    isDeployed: async (account) =>
      (
        await withReadTimeout(
          thor.accounts.getAccount(Address.of(account)),
        )
      ).hasCode,
    getOwner: async (account) =>
      readAddress(
        await withReadTimeout(
          thor.contracts.load(account, accountAbi).read.owner(),
        ),
      ),
  };
}
