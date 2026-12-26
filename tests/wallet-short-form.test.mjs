import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { nodeWallet, shortWallet } from '../src/lib/networkAppViewHelpers.ts';

test('Member screens shorten every listed wallet to 0x plus three and three characters', () => {
  const wallet = '0xabcdef0000000000000000000000000000000123';
  assert.equal(nodeWallet(wallet), '0xABC…123');
  assert.equal(shortWallet(wallet), '0xABC…123');
  for (const file of ['AppHeader', 'WalletControl', 'HomeClient', 'NetworkWalletIdentity', 'PublicNetworkExplorer']) {
    const source = readFileSync(`src/components/${file}.tsx`, 'utf8');
    assert.doesNotMatch(source, /(?:wallet|ddress)\.slice\(-[4-9]\)/, file);
  }
});
