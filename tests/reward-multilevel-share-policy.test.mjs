import test from 'node:test';
import assert from 'node:assert/strict';
import {categories,isShareLink,shareCopy,verifyShareContent,displayB3tr} from '../src/lib/rewards/multilevelSharePolicy.ts';

for(const category of categories) test('independent '+category+' share requires exact round, amount, link and tags',()=>{
  const f={category,base:'150123456789000000000',round:128,link:'https://veinvite.vercel.app/s/abcdefghijklmnop?xp=abcdef'};
  const copy=shareCopy(f);
  assert.ok(copy.replace(f.link,'x'.repeat(23)).length<=280);
  assert.equal(verifyShareContent(f,copy+' Thanks!',[f.link]),'VALID');
  assert.equal(verifyShareContent(f,copy.replace('#VeChain #Web3 #Crypto',''),[f.link]),'VALID');
  assert.equal(verifyShareContent(f,undefined,[f.link]),'RETRY');
  assert.equal(verifyShareContent(f,copy,[]),'RETRY');
  for(const bad of ['Round 128','150.12','@Veinvite','#B3TR','#VeBetterDAO','reward']){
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
test('a share link may come back from X in another form, but site, page and token must match',()=>{
  const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp=abcdef&card=active';
  const page='https://veinvite.vercel.app/s/abcdefghijklmnop';
  for(const same of [link,page+'?xp=abcdef',page+'/?xp=abcdef&card=active',page+'?card=active&xp=abcdef',
    page+'?xp=abcdef&amp;card=active',page+'?xp=ABCDEF&utm_source=x',' '+link+' ']) assert.equal(isShareLink(same,link),true,same);
  for(const other of [undefined,'','not a link',page,page+'?xp=abcdef1',page+'?xp=abcdef&xp=other',page+'2?xp=abcdef',
    link.replace('https','http'),link.replace('veinvite.','evil.'),link.replace('https://','https://x@'),
    'https://evil.example/?u='+encodeURIComponent(link)]) assert.equal(isShareLink(other,link),false,String(other));
});
test('the longest prepared post fits a free X account, which allows 280 with every link counted as 23',()=>{
  const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp='+'a'.repeat(64);
  for(const category of categories) for(const base of ['1','9999999990000000000000000']){
    const text=shareCopy({category,base,round:999999,link:link+'&card='+category});
    // Letters up to U+10FF count once on X, so the string length is the X length.
    assert.ok([...text].every(c=>c.codePointAt(0)<=0x10ff));
    assert.ok(text.replace(link+'&card='+category,'x'.repeat(23)).length<=280);
  }
});
