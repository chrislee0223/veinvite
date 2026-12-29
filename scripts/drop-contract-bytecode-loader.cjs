/**
 * @vechain/vechain-contract-types carries the full compiled program of every
 * contract, which is only needed to deploy a new copy of it. The wallet
 * package just reads and calls existing contracts, so phones downloaded those
 * programs for nothing. This build step empties them; the contract
 * descriptions (abi) stay exactly as they are.
 */
const BYTECODE = /^const _bytecode = "0x[0-9a-zA-Z_$]*";$/m;

module.exports = function dropContractBytecode(source) {
  return source.replace(BYTECODE, 'const _bytecode = "0x";');
};
