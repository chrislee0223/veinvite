import test from 'node:test';
import assert from 'node:assert/strict';
import {isShareLink,receivedTypes,shareCard,shareCopy,verifyShareContent,displayB3tr} from '../src/lib/rewards/multilevelSharePolicy.ts';

const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp=abcdef';
const types=['onboarding','active','leader'];
const mixes=[1,2,3,4,5,6,7].map(bits=>types.filter((_,i)=>bits&1<<i));
const round=(kinds,friends,base='150123456789000000000',number=128)=>
  ({round:number,base,friends,breakdown:kinds.map(category=>({category,baseClaimWei:'1'}))});

for(const kinds of mixes) test('the prepared post is accepted and needs round, amount, link and tags: '+kinds.join(' + '),()=>{
  for(const friends of [undefined,{onboarding:0,direct:0,active:0},{onboarding:2,direct:1,active:1}]){
    const row=round(kinds,friends), f={round:128,base:row.base,link}, copy=shareCopy(row,link);
    assert.equal(verifyShareContent(f,copy+' Thanks!',[link]),'VALID');
    assert.equal(verifyShareContent(f,copy.replace('#VeChain #Web3 #Crypto',''),[link]),'VALID');
    assert.equal(verifyShareContent(f,undefined,[link]),'RETRY');
    assert.equal(verifyShareContent(f,copy,[]),'RETRY');
    for(const bad of ['Round 128','150.12','@Veinvite','#B3TR','#VeBetterDAO'])
      assert.equal(verifyShareContent(f,copy.replace(bad,''),[link]),'MISMATCH',bad);
    for(const invalid of ['Round 1280','Round 128.5','Round 128/129','Round 128-129','Round 128 Round 128','Round 128 and Round 131','Round 128abc'])
      assert.equal(verifyShareContent(f,copy.replace('Round 128',invalid),[link]),'MISMATCH',invalid);
    assert.equal(verifyShareContent(f,copy,[link+'1']),'MISMATCH');
    // The other words are the author's own.
    assert.equal(verifyShareContent(f,copy.replace(/2 new friends|1 active friend/,'My friends'),[link]),'VALID');
  }
});
test('a post names only the rewards received, with their settled numbers',()=>{
  const first=(kinds,friends)=>shareCopy(round(kinds,friends),link).split('\n\nVeBetter')[0];
  const amount='I earned 150.12 #B3TR 🎉';
  assert.equal(first(['onboarding'],{onboarding:1,direct:1,active:0}),'I brought 1 new friend to VeBetterDAO with @Veinvite and '+amount);
  assert.equal(first(['onboarding'],{onboarding:3,direct:1,active:0}),'3 new friends joined VeBetterDAO through my @Veinvite network and '+amount);
  assert.equal(first(['active'],{onboarding:0,direct:0,active:1}),'1 active friend in my @Veinvite network this round and '+amount);
  assert.equal(first(['onboarding','active'],{onboarding:2,direct:2,active:3}),
    'This round with @Veinvite:\n🤝 2 new friends\n🔥 3 active friends\n'+amount);
  assert.equal(first(types,{onboarding:5,direct:4,active:8}),'Round leader on @Veinvite 🏆\n🤝 5 new friends\n🔥 8 active friends\n'+amount);
  assert.equal(first(['leader'],{onboarding:5,direct:5,active:0}),'Round leader on @Veinvite 🏆\n'+amount);
  assert.equal(first(['active']),'This round with @Veinvite:\n🔥 Active friends\n'+amount,'numbers that are not known are left out');
  // A reward that was taken back in full did not arrive.
  assert.deepEqual(receivedTypes({breakdown:[{category:'active',baseClaimWei:'0'},{category:'onboarding',baseClaimWei:'9'}]}),['onboarding']);
  assert.deepEqual([types,['onboarding','active'],['active'],[]].map(kinds=>shareCard(round(kinds))),['leader',null,'active',null]);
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
  const long=link+'a'.repeat(64)+'&card=onboarding', many=999999;
  // X counts letters up to U+10FF and the general punctuation once, and everything else, such as an emoji, twice.
  const size=text=>[...text].reduce((sum,c)=>sum+(c.codePointAt(0)<=0x10ff?1:2),0);
  for(const kinds of mixes) for(const base of ['1','9999999990000000000000000']) for(const direct of [1,many]){
    const text=shareCopy(round(kinds,{onboarding:many,direct,active:many},base,999999),long);
    assert.ok(size(text.replace(long,'x'.repeat(23)))<=280,text);
  }
});
