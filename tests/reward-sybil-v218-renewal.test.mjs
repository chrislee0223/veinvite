import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// Run the shipped logic with deterministic chain and PostgREST adapters.
function load(file, exported, imports) {
  const body = stripTypeScriptTypes(readFileSync('src/lib/sybil/v2/' + file + '.ts', 'utf8'))
    .replace(/^import [^;]*;/gm, '').replace(/export async function /g, 'async function ');
  return new Function(...Object.keys(imports), body + '\nreturn {' + exported + '}')(...Object.values(imports));
}

const wallet = '0x' + '2'.repeat(40);
const hex = n => '0x' + BigInt(n).toString(16).padStart(64, '0');
const log = (block, id = block, source = 1) => ({
  topics: ['', hex(source)], data: hex(1000000000000000001n),
  meta: { blockNumber: block, txID: hex(id) },
});
function reader(filterRawEventLogs) {
  return load('postVoteFunding','readPostVoteFundingObservation',{
    ThorClient: { at: () => ({ logs: { filterRawEventLogs } }) },
    getVeBetterNetworkConfig: () => ({ network: 'mainnet', b3trAddress: 'token' }),
  }).readPostVoteFundingObservation;
}
function gate(scan, response = { ready: true, hold: false, matches: [], reviewed: false }) {
  const rows = [];
  const db = {
    from(name) {
      assert.equal(name, 'sybil_v2_evidence_records');
      return { select(){return this;}, eq(){return this;}, maybeSingle(){return {data:null};},
        upsert(row){rows.push(row); return {};} };
    },
    rpc: () => ({data: response}),
  };
  return { rows, ...load('fundingGate','checkFinalizedFunding,newFundingForOperatorClear',{
    readPostVoteFundingObservation: scan, supabaseAdmin: db, SYBIL_V2_ANALYZER_VERSION: 'test',
  }) };
}

test('renewal reads consecutive inclusive windows from original activation to last proof', async () => {
  const seen = [];
  const api = gate(reader(async ({criteriaSet,range})=>{
    assert.ok(range.to-range.from <= 777600);
    if (criteriaSet[0].address !== 'token') return [];
    seen.push([range.from,range.to]);
    return [log(range.from),log(range.to)];
  }));
  await api.checkFinalizedFunding('TESTRZ2',wallet,25546954,26791019,26791070,new Set());
  assert.deepEqual(seen,[[25546954,26324554],[26324555,26791070]]);
  assert.equal(api.rows.length,1);
  const proof=api.rows[0].evidence;
  assert.equal(proof.voteBlock,26791019);
  assert.equal(proof.throughBlock,26791070);
  assert.equal(proof.sourceCount,1);
  assert.equal(proof.sources[0].totalAmountWei,'4000000000000000004');
  assert.equal(proof.sources[0].firstBlock,25546954);
  assert.equal(proof.sources[0].lastBlock,26791070);
});

test('the first block over 90 days is read, an incomplete second window never persists', async () => {
  for (const span of [777600,777601]) {
    const api=gate(reader(async ({range})=>{
      if(range.from>20) throw Error('second segment unavailable');
      return [];
    }));
    const check=api.checkFinalizedFunding('TESTRZ2',wallet,20,20+span,20+span,new Set());
    if(span===777600) await check;
    else await assert.rejects(check,/second segment unavailable/);
    assert.equal(api.rows.length,span===777600?1:0);
  }
});

test('full evidence covers more than 40 sources and 1000 events without changing the legacy display cap', async()=>{
  const scan=reader(async ({options:{offset,limit},criteriaSet})=>{
    if(criteriaSet[0].address!=='token') return [];
    return Array.from({length:Math.min(limit,1001-offset)},(_,i)=>log(25,offset+i,1+(offset+i)%41));
  });
  const api=gate(scan);
  await api.checkFinalizedFunding('TESTRZ2',wallet,20,30,30,new Set());
  assert.equal(api.rows[0].evidence.sources.length,41);
  assert.equal(api.rows[0].evidence.inboundB3trTransfers,1001);
  assert.equal(api.rows[0].evidence.sourcesTruncated,false);
  await assert.rejects(scan({walletAddress:wallet,network:'mainnet',activationBlock:20,
    voteBlock:30,protocolSources:new Set()}),/event limit/);
});

test('repeated chain pages and missing transfer proof cannot clear',async()=>{
  const api=gate(reader(async()=>Array.from({length:200},(_,i)=>log(25,i))));
  await assert.rejects(api.checkFinalizedFunding('TESTRZ2',wallet,20,30,30,new Set()),/did not advance/);
  assert.equal(api.rows.length,0);
  const invalid=gate(reader(async()=>[log(31)]));
  await assert.rejects(invalid.checkFinalizedFunding('TESTRZ2',wallet,20,30,30,new Set()),/invalid chain event/);
  assert.equal(invalid.rows.length,0);
});

test('manual approval respects identical evidence, changed peers and missing finality', async()=>{
  const current={completed_checks:['FINALIZED_FUNDING']};
  for (const reviewed of [true,false]) {
    const api=gate(null,{ready:true,hold:true,matches:[{}],reviewed});
    assert.equal(await api.newFundingForOperatorClear('TESTRZ2',current),!reviewed);
    assert.equal(await api.newFundingForOperatorClear('TESTRZ2',{completed_checks:[]}),true);
  }
  const api=gate(null,{ready:true,hold:true,matches:[{}]});
  await assert.rejects(api.newFundingForOperatorClear('TESTRZ2',current),/unavailable/);
});

test('an early vote and later app completion remain the same reviewed attempt',async()=>{
  const values={
    invitations:{activation_network:'mainnet'},
    sybil_v2_referral_assessments:{updated_at:'2026-12-25T10:00:00Z',
      evidence_summary:{missionRetryAttemptNo:3,missionRetryCompletionBlock:200}},
  };
  const attempt={voteCompleted:true,attemptNo:3,voteBlock:180,appsCompletedBlock:200};
  const {hasNewEvidenceForCurrentAssessment: check}=load('assessmentFreshness','hasNewEvidenceForCurrentAssessment',{
    supabaseAdmin:{from(name){return {select(){return this;},eq(){return this;},in(){return this;},
      gt(){return this;},order(){return this;},limit(){return this;},maybeSingle(){return {data:values[name]};}};},
      rpc(){return {data:false};}},
    readMissionAttemptDisplays:async()=>new Map([['TESTRZ2',attempt]]),
  });
  assert.equal(await check('TESTRZ2'),false);
  values.operator_sybil_v2_assessment_candidates={assessment_source:'OPERATOR',current_clearance_id:null};
  assert.equal(await check('TESTRZ2'),false);
  attempt.appsCompletedBlock=201;
  assert.equal(await check('TESTRZ2'),true);
  attempt.appsCompletedBlock=200;
  values.sybil_v2_evidence_records={created_at:'2026-12-25T11:00:00Z'};
  assert.equal(await check('TESTRZ2'),true);
});

test('both token filters preserve the exact bounds, deny malformed ranges and skip protocol sources', async()=>{
  const seen = [];
  const scan = reader(async ({criteriaSet,range})=>{
    seen.push([criteriaSet[0].address,range.from,range.to]);
    return [log(range.from,1,1),log(range.to,2,3)];
  });
  const args={walletAddress:wallet,network:'mainnet',activationBlock:20,voteBlock:21,
    protocolSources:new Set(['0x'+'1'.padStart(40,'0')])};
  await assert.rejects(scan({...args,voteBlock:19}),/invalid scan boundaries/);
  const proof=await scan(args);
  assert.deepEqual(seen,[['token',20,21],['0x0000000000000000000000000000456e65726779',20,21]]);
  assert.equal(proof.excludedProtocolTransfers,2);
  assert.deepEqual(proof.sources.map(row=>row.asset),['B3TR','VTHO']);
  assert.ok(proof.sources.every(row=>row.firstBlock===21 && row.lastBlock===21));
});
