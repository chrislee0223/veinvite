import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

import * as standIn from '../src/lib/unusedSocialLogin.ts';

const require = createRequire(import.meta.url);
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const KIT = 'node_modules/@vechain/vechain-kit/dist';

test('the stand-in offers everything the wallet package takes from Privy', async () => {
  const wanted = new Set();
  for (const file of await readdir(new URL(`../${KIT}/`, import.meta.url))) {
    if (!file.endsWith('.mjs')) continue;
    const source = await read(`${KIT}/${file}`);
    for (const [, names] of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@privy-io\/react-auth"/g)) {
      for (const name of names.split(',')) wanted.add(name.trim().split(' as ')[0]);
    }
  }
  assert.ok(wanted.size > 0, 'the wallet package no longer uses Privy: remove the stand-in');
  for (const name of wanted) assert.equal(typeof standIn[name], 'function', name);
});

test('it never reports a login and never keeps the wallet waiting', async () => {
  const privy = standIn.usePrivy();
  assert.equal(privy.ready, true);
  assert.equal(privy.authenticated, false);
  assert.equal(privy.user, null);
  assert.equal(standIn.useLoginWithOAuth().loading, false);
  assert.equal(standIn.usePrivy(), privy, 'the same object, so effects do not repeat');
  await privy.logout();
  await assert.rejects(privy.login());
});

test('VeInvite offers only VeWorld and WalletConnect', async () => {
  const provider = await read('src/components/VeChainProvider.tsx');
  const methods = [...provider.matchAll(/method: '([^']+)'/g)].map(([, name]) => name);
  assert.deepEqual([...new Set(methods)].sort(), ['veworld', 'wallet-connect']);
  assert.doesNotMatch(provider, /privy=/);
});

test('only the compiled contract programs are dropped, and nothing deploys them', async () => {
  const drop = require('../scripts/drop-contract-bytecode-loader.cjs');
  const source = await read(
    'node_modules/@vechain/vechain-contract-types/dist/esm/typechain-types/factories/@vechain/stargate-contracts-artifacts/artifacts/contracts/Stargate__factory.js',
  );
  const small = drop(source);
  assert.ok(small.length < source.length / 2 || source.length - small.length > 20_000);
  const abi = (text) => text.slice(text.indexOf('const _abi'), text.indexOf('const _bytecode'));
  assert.equal(abi(small), abi(source));
  assert.equal(small.slice(small.indexOf('const _bytecode')).split('\n').slice(1).join('\n'),
    source.slice(source.indexOf('const _bytecode')).split('\n').slice(1).join('\n'));
  assert.doesNotMatch(await read(`${KIT}/index.mjs`), /\.bytecode\b|getDeployTransaction|\.deploy\(/);
});
