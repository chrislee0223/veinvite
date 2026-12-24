/** The network this build talks to. Test builds say so on screen, the live app does not. */
export const rewardNetwork = (process.env.NEXT_PUBLIC_NETWORK_TYPE || 'main') === 'main' ? 'mainnet' : 'testnet';
