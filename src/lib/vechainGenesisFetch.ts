/**
 * The wallet SDK asks the public node for block 0 before it restores a wallet,
 * and repeats it three or four times per visit (0.35 s typical, 1.5 s slow).
 * Block 0 of VeChain mainnet can never change, so it is answered locally.
 * Every other request, other networks included, goes out untouched.
 */
const MAINNET_GENESIS_URL = 'https://mainnet.vechain.org/blocks/0';

export const MAINNET_GENESIS_BLOCK = {
  number: 0,
  id: '0x00000000851caf3cfdb6e899cf5958bfb1ac3413d346d43539627e6be7ec1b4a',
  size: 170,
  parentID: '0xffffffff53616c757465202620526573706563742c20457468657265756d2100',
  timestamp: 1530316800,
  gasLimit: 10000000,
  beneficiary: '0x0000000000000000000000000000000000000000',
  gasUsed: 0,
  totalScore: 0,
  txsRoot: '0x45b0cfc220ceec5b7c1c62c4d4193d38e4eba48e8815729ce75f9c0ab0e4c1c0',
  txsFeatures: 0,
  stateRoot: '0x09bfdf9e24dd5cd5b63f3c1b5d58b97ff02ca0490214a021ed7d99b93867839c',
  receiptsRoot: '0x45b0cfc220ceec5b7c1c62c4d4193d38e4eba48e8815729ce75f9c0ab0e4c1c0',
  com: false,
  signer: '0x0000000000000000000000000000000000000000',
  isTrunk: true,
  isFinalized: true,
  transactions: [],
};

export function answerGenesisLocally(fetchImpl: typeof fetch): typeof fetch {
  return (input, init) => {
    const request = typeof input === 'object' && 'url' in input ? input : null;
    const url = request ? request.url : String(input);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    if (url !== MAINNET_GENESIS_URL || method !== 'GET') {
      return fetchImpl(input, init);
    }
    return Promise.resolve(new Response(JSON.stringify(MAINNET_GENESIS_BLOCK), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'x-genesis-id': MAINNET_GENESIS_BLOCK.id,
      },
    }));
  };
}
