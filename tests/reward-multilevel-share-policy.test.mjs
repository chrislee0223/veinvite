import test from 'node:test';
import assert from 'node:assert/strict';
import {categories,shareCopy,verifyShareContent,displayB3tr} from '../src/lib/rewards/multilevelSharePolicy.ts';

for(const category of categories) test('independent '+category+' share requires exact round, amount, link and tags',()=>{
  const f={category,base:'150123456789000000000',round:128,link:'https://veinvite.vercel.app/s/abcdefghijklmnop?xp=abcdef'};
  const copy=shareCopy(f);
  assert.ok(copy.replace(f.link,'x'.repeat(23)).length<=280);
  assert.equal(verifyShareContent(f,copy+' Thanks!',[f.link]),'VALID');
  assert.equal(verifyShareContent(f,undefined,[f.link]),'RETRY');
  assert.equal(verifyShareContent(f,copy,[]),'RETRY');
  for(const bad of ['Round 128','150.12','VeInvite','#B3TR','#VeBetterDAO','reward']){
    assert.equal(verifyShareContent(f,copy.replace(bad,''),[f.link]),'MISMATCH');
  }
  assert.equal(verifyShareContent(f,copy.replace('Round 128','Round 1280'),[f.link]),'MISMATCH');
  for(const invalid of ['Round 128.5','Round 128/129','Round 128-129','Round 128 Round 128','Round 128 and Round 131','Round 128abc']){
    assert.equal(verifyShareContent(f,copy.replace('Round 128',invalid),[f.link]),'MISMATCH');
  }
  assert.equal(verifyShareContent(f,copy,[f.link+'1']),'MISMATCH');
  assert.equal(verifyShareContent({...f,category:categories[(categories.indexOf(category)+1)%3]},copy,[f.link]),'MISMATCH');
});
test('display uses exact integer values and preserves small awards',()=>{
  assert.equal(displayB3tr('1'),'0.000000000000000001');
  assert.equal(displayB3tr('3500000000000000'),'0.0035');
  assert.equal(displayB3tr('9999999999999999999999999'),'10000000.00');
  assert.equal(displayB3tr('150125000000000000000'),'150.13');
});
