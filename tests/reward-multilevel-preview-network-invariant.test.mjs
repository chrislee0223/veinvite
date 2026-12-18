import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isExactMultilevelPreviewNetwork,
} from '../src/lib/rewards/multilevelPreviewNetworkInvariant.ts';

test('staged preview uses only matching non-mainnet provider identity',()=>{
  assert.equal(isExactMultilevelPreviewNetwork('testnet','testnet'),true);
  assert.equal(isExactMultilevelPreviewNetwork('testnet-staging','testnet-staging'),true);
  assert.equal(isExactMultilevelPreviewNetwork('testnet','testnet-staging'),false);
  assert.equal(isExactMultilevelPreviewNetwork('testnet-staging','testnet'),false);
});
test('production, missing, malformed or caller-differing identities fail closed',()=>{
  for (const [requested,configured] of [
    ['mainnet','mainnet'],['mainnet','testnet'],['testnet','mainnet'],
    ['testnet',undefined],[undefined,'testnet'],['TESTNET','testnet'],
    [null,'testnet'],['testnet-staging',null],['testnet-staging',''],
  ]){
    assert.equal(isExactMultilevelPreviewNetwork(requested,configured),false);
  }
});
