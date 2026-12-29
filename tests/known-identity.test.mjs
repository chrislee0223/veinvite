import assert from 'node:assert/strict';
import test from 'node:test';

const A = '0x' + 'a'.repeat(40);
const B = '0x' + 'b'.repeat(40);
const KEY = 'veinvite_known_identity_v1';

let turn = 0;
async function visit(stored) {
  const box = new Map(stored ? [[KEY, stored]] : []);
  globalThis.window = { localStorage: {
    getItem: (key) => box.get(key) ?? null,
    setItem: (key, value) => box.set(key, value),
  } };
  globalThis.document = { createElement: () => ({
    getContext: () => ({ drawImage() {} }),
    toDataURL: () => 'data:image/webp;base64,AAAA',
  }) };
  const known = await import(`../src/lib/knownIdentity.ts?visit=${turn++}`);
  return { known, stored: () => box.get(KEY) };
}
const image = { naturalWidth: 640, naturalHeight: 320 };

test('a confirmed name and picture are there on the next visit', async () => {
  const first = await visit();
  first.known.rememberKnownName(A.toUpperCase().replace('0X', '0x'), 'friend.veworld.vet');
  first.known.rememberKnownPicture(A, image);
  const next = await visit(first.stored());
  assert.equal(next.known.readKnownName(A), 'friend.veworld.vet');
  assert.equal(next.known.readKnownPicture(A), 'data:image/webp;base64,AAAA');
  assert.equal(next.known.readKnownName(B), null);
});

test('a removed picture or name is forgotten, and a new name does not keep the old picture', async () => {
  const { known, stored } = await visit();
  known.rememberKnownName(A, 'one.vet');
  known.rememberKnownPicture(A, image);
  known.rememberKnownPicture(A, null);
  assert.equal(known.readKnownPicture(A), null);
  known.rememberKnownPicture(A, image);
  known.rememberKnownName(A, 'two.vet');
  assert.equal(known.readKnownPicture(A), null);
  known.rememberKnownName(A, null);
  assert.equal((await visit(stored())).known.readKnownName(A), null);
});

test('old, broken or foreign entries are ignored, and the store stays small', async () => {
  const day = 24 * 60 * 60_000;
  const { known, stored } = await visit(JSON.stringify({
    [A]: { name: 'old.vet', at: Date.now() - 31 * day },
    [B]: { name: 'b.vet', picture: 'https://example.com/track.png', at: Date.now() - day },
    c: null,
  }));
  assert.equal(known.readKnownName(A), null);
  assert.equal(known.readKnownName(B), 'b.vet');
  assert.equal(known.readKnownPicture(B), null);
  for (let i = 0; i < 230; i++) {
    const wallet = '0x' + String(i).padStart(40, '0');
    known.rememberKnownName(wallet, i + '.vet');
    known.rememberKnownPicture(wallet, image);
  }
  const entries = Object.values(JSON.parse(stored()));
  assert.equal(entries.length, 200);
  assert.equal(entries.filter((entry) => entry.picture).length, 40);
  assert.equal((await visit('not json')).known.readKnownName(B), null);
});
