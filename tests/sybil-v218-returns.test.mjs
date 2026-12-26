import assert from 'node:assert/strict';
import test from 'node:test';
import { GAS_TOKEN, TRANSFER_EVENT, matchReturnTransfers } from '../src/lib/sybil/v2/returnWindow.ts';
import { evaluateSybilV2Policy } from '../src/lib/sybil/v2/policy.ts';

const addr = n => '0x'+n.repeat(40);
const topic = w => '0x'+w.slice(2).padStart(64,'0');
const wallet = addr('1'), sink = addr('2'), token = addr('3');
function log(asset, second, tx, dest=sink) {
  return { address:asset, topics:[TRANSFER_EVENT,topic(wallet),topic(dest)],
    data: '0x'+'f'.repeat(64), meta:{ blockTimestamp:second, blockNumber:second,
      txID:'0x'+tx.repeat(64) } };
}
const b = log(token,100,'b');
const match = (gas,excluded=[]) => matchReturnTransfers(wallet,token,90,500,[b],gas,new Set(excluded));
test('Inclusive five-minute window and exact Wei',()=>{
  const [row]=match([log(GAS_TOKEN,400,'c')]);
  assert.equal(row.gas.second,400);
  assert.equal(row.token.amountWei,((1n<<256n)-1n).toString());
});
test('Unrelated transfers never corroborate a return',()=>{
  for (const fee of [log(GAS_TOKEN,401,'a'),log(GAS_TOKEN,95,'a'),
    log(GAS_TOKEN,110,'b'),log(GAS_TOKEN,110,'c',addr('4'))]) {
    assert.equal(match([fee])[0].gas,undefined);
  }
  assert.deepEqual(match([log(GAS_TOKEN,101,'c')],[sink]),[]);
});
test('Malformed receipt and incorrect wallet fail closed',()=>{
  assert.throws(()=>match([{...b,data:'0x0'}]));
  assert.throws(()=>matchReturnTransfers(addr('4'),token,90,500,[b],[],new Set()));
  assert.throws(()=>matchReturnTransfers(wallet,token,101,500,[b],[],new Set()));
});
test('Replay the observed three paired sends and the fourth without a matching gas transfer',()=>{
  for(const delay of [180,60,60,null]) {
    const [row]=match(delay ? [log(GAS_TOKEN,100+delay,'a')] : []);
    assert.equal(!!row.gas,delay!==null);
  }
});
test('Coordinated funding holds for review. A missing check cannot clear.',()=>{
  const decide = (signals, requiredChecksComplete=true) =>
    evaluateSybilV2Policy({signals, requiredChecksComplete}).state;
  assert.equal(decide([]),'CLEAR');
  assert.equal(decide([],false),'ANALYSIS_PENDING');
  assert.equal(decide([{code:'COORDINATED_MISSION_FUNDING',family:'FUNDING',strength:'HIGH',score:60}]),'HOLD');
});
