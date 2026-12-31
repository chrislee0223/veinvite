// CI-only differential check against the disposable PostgreSQL service.
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {buildMultilevelSettlementManifest} from '../src/lib/rewards/multilevelSettlementManifest.ts';

assert.equal(process.env.PGHOST,'localhost');
assert.equal(process.env.CI,'true');
const fixture=readFileSync(new URL('../docs/staged-sql/20261119_multilevel_atomic_rehearsal_fixture_test.sql',import.meta.url),'utf8');
const setup=fixture.slice(0,fixture.indexOf('DO $test$'));
const activity=fixture.match(/INSERT INTO veinvite_multilevel_staging\.verified_round_activity[^;]+;/u)?.[0];
assert.ok(activity && setup.includes('BEGIN;'));
for (const participantPoolWei of ['1000000000000000001','12345678901234567890129','1000000000000000099']) {
  const fundedRound=setup+activity+String.raw`
    UPDATE veinvite_multilevel_staging.round_books
    SET participant_pool_wei=:'pool'::numeric,budget_onboarding_wei=div(:'pool'::numeric*60,100),
        budget_active_wei=div(:'pool'::numeric*30,100),budget_leader_wei=div(:'pool'::numeric*10,100),
        budget_dust_wei=:'pool'::numeric-div(:'pool'::numeric*60,100)
          -div(:'pool'::numeric*30,100)-div(:'pool'::numeric*10,100)
    WHERE network='testnet' AND round_id=992131;
  `;
  const args=['-X','-v','ON_ERROR_STOP=1','-v','pool='+participantPoolWei];
  const snapshot=execFileSync('psql',[...args,'-qAt'],{
    input:fundedRound+"SELECT public.multilevel_preview_round_input_v1('testnet',992131); ROLLBACK;",
    encoding:'utf8',
  });
  const round=JSON.parse(snapshot);
  assert.equal(round.participantPoolWei,participantPoolWei);
  assert.equal(round.onboardingEvents.length,1);
  assert.equal(round.activeEvents.length,1);
  const manifest=buildMultilevelSettlementManifest(round);
  assert.equal(manifest.entitlements.length,11);
  const sql=fundedRound+String.raw`
    SELECT set_config('qa.manifest',:'manifest',true) IS NOT NULL;
    DO $check$
    DECLARE m jsonb:=current_setting('qa.manifest')::jsonb;
    BEGIN
      BEGIN
        PERFORM public.multilevel_preview_rehearse_settlement_v1('testnet',992131,
          jsonb_set(m,'{participantPoolWei}',to_jsonb(((m->>'participantPoolWei')::numeric+1)::text)));
        RAISE EXCEPTION 'Unexpected extra funding accepted';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM<>'MULTILEVEL_REHEARSAL_FUNDING_MISMATCH' THEN RAISE; END IF;
      END;
      PERFORM public.multilevel_preview_rehearse_settlement_v1('testnet',992131,m);
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(m->'entitlements') entry
        LEFT JOIN veinvite_multilevel_staging.entitlements e ON e.entitlement_key=entry->>'entitlementId'
        WHERE e.base_wei::text IS DISTINCT FROM entry->>'baseClaimWei'
           OR e.x_share_wei::text IS DISTINCT FROM entry->>'xShareHeldWei'
      ) THEN RAISE EXCEPTION 'DB and application disagree on claim amounts'; END IF;
    END;
    $check$;
    ROLLBACK;
  `;
  execFileSync('psql',[...args,'-v','manifest='+JSON.stringify(manifest)],
    {input:sql,stdio:['pipe','inherit','inherit']});
}

// A round with no verified events must return every unit exactly once.
const empty = buildMultilevelSettlementManifest({
  roundId:992131, participantPoolWei:'1000', onboardingEvents:[], activeEvents:[],
});
const emptySetup = setup.slice(0, setup.indexOf('INSERT INTO veinvite_multilevel_staging.verified_events'));
assert.ok(emptySetup.includes('round_books') && !emptySetup.includes('verified_events'));
execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-v','manifest='+JSON.stringify(empty)], {
  input:emptySetup+String.raw`
    SELECT set_config('qa.empty_manifest',:'manifest',true) IS NOT NULL;
    DO $empty$
    DECLARE m jsonb:=current_setting('qa.empty_manifest')::jsonb;
    BEGIN
      BEGIN
        PERFORM public.multilevel_preview_rehearse_settlement_v1('testnet',992131,
          jsonb_set(m,'{categoryCarryNextWei,leader}',to_jsonb('50'::text)));
        RAISE EXCEPTION 'Unexpected category carry accepted';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM<>'MULTILEVEL_CATEGORY_CARRY_DISABLED:leader' THEN RAISE; END IF;
      END;
      IF public.multilevel_preview_rehearse_settlement_v1('testnet',992131,m)
        IS DISTINCT FROM 'REHEARSAL_SEALED_NO_PAYOUT' THEN RAISE EXCEPTION 'Empty round failed'; END IF;
      IF public.multilevel_preview_rehearse_settlement_v1('testnet',992131,m)
        IS DISTINCT FROM 'ALREADY_REHEARSED_NO_PAYOUT' THEN RAISE EXCEPTION 'Replay failed'; END IF;
      IF (SELECT coalesce(sum(amount_wei),0) FROM veinvite_multilevel_staging.return_ledger
        WHERE network='testnet' AND source_round_id=992131 AND destination_round_id=992132
        AND reason='EMPTY_CATEGORY_GENERAL')<>1000
        OR EXISTS (SELECT 1 FROM veinvite_multilevel_staging.category_carry_forward
          WHERE network='testnet' AND source_round_id=992131)
        THEN RAISE EXCEPTION 'Invalid empty round return'; END IF;
    END;
    $empty$;
    ROLLBACK;
  `,stdio:['pipe','inherit','inherit'],
});

import {prepareSettlementUpload} from '../src/lib/rewards/multilevelSettlementUpload.ts';

// Exercise actual DB limits, missing parts, corrupt uploads, and retries after a lost response.
const localArgs=['-qAtX','-v','ON_ERROR_STOP=1'];
execFileSync('psql',localArgs,{stdio:['pipe','inherit','inherit'],
  input:readFileSync(new URL('../docs/staged-sql/20261224_multilevel_seal_statistics_preview_v2.sql',import.meta.url),'utf8')});
for(const n of [1500,10000]) {
// Autovacuum can record zero rows while the pages remain. Reproduce that just before a large round.
execFileSync('psql',localArgs,{stdio:['pipe','inherit','inherit'],input:['verified_events','verified_round_activity',
  'entitlements','return_ledger'].map(t=>'VACUUM (TRUNCATE false) veinvite_multilevel_staging.'+t+';').join('\n')});
const largeSetup=emptySetup.replace('1000,600,300,100','1000000000,600000000,300000000,100000000')+activity+`
  INSERT INTO veinvite_multilevel_staging.verified_events(
    network,policy_version,round_id,event_key,event_kind,actor_wallet,first_onboarded_round_id,
    rewarded_dapp_round_id,proof_version,chain_proof_fingerprint,identity_clearance_ref,evidence)
  SELECT 'testnet','multilevel-v1',992131,'e'||i,'ONBOARDING','0x'||lpad(to_hex(i+100),40,'0'),
    992131,992130,'fixture',encode(sha256(convert_to(i::text,'UTF8')),'hex'),'proof'||i,
    jsonb_build_object('uplines',(SELECT jsonb_agg(jsonb_build_object(
      'wallet','0x'||lpad(to_hex(j),40,'0'),'active',true) ORDER BY j) FROM generate_series(2,6) j))
  FROM generate_series(1,${n}) i;
`;
const snapshot=execFileSync('psql',localArgs,{
  input:largeSetup+"SELECT public.multilevel_preview_round_input_v1('testnet',992131); ROLLBACK;",
  encoding:'utf8',maxBuffer:16*1024*1024,
});
const big=buildMultilevelSettlementManifest(JSON.parse(snapshot));
assert.equal(big.entitlements.length,5*n+1);
const parts=prepareSettlementUpload(big);
assert.ok(parts?.length>1);
const digest=parts[0].p_digest;
const upload=p=>`SELECT public.multilevel_preview_stage_v2('testnet',992131,'${digest}',${p.p_count},${p.p_index},'${p.p_chunk}');`;
const seal=`public.multilevel_preview_seal_v2('testnet',992131,'${digest}',${parts.length})`;
const fail=(stmt,reason)=>`DO $bad$ BEGIN
  BEGIN PERFORM ${stmt}; RAISE EXCEPTION 'Unexpected acceptance';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'${reason}' THEN RAISE; END IF; END;
END; $bad$;`;
const all=parts.map(upload).join('\n');
execFileSync('psql',localArgs,{timeout:90000,input:largeSetup+upload(parts[0])+upload(parts[0])+
  fail(seal,'INCOMPLETE_OR_CORRUPT_STAGE')+
  fail(upload({...parts[0],p_chunk:'YQ=='}).slice(7,-1),'CONFLICTING_STAGE_PART')+
  'SAVEPOINT corrupt;'+parts.slice(1).map(p=>upload({...p,p_chunk:'YQ=='})).join('\n')+
  fail(seal,'INCOMPLETE_OR_CORRUPT_STAGE')+'ROLLBACK TO SAVEPOINT corrupt;'+all+
  `DO $big$ BEGIN
    IF ${seal} IS DISTINCT FROM 'REHEARSAL_SEALED_NO_PAYOUT' THEN RAISE EXCEPTION 'Seal failed'; END IF;
  END; $big$;`+all+
  `DO $big$ BEGIN
    IF ${seal} IS DISTINCT FROM 'ALREADY_REHEARSED_NO_PAYOUT' THEN RAISE EXCEPTION 'Replay failed'; END IF;
    IF (SELECT count(*) FROM veinvite_multilevel_staging.entitlements WHERE round_id=992131)<>${big.entitlements.length}
      OR EXISTS(SELECT 1 FROM veinvite_multilevel_staging.upload_parts_v2 WHERE round_id=992131)
      THEN RAISE EXCEPTION 'Incorrect ledger or leftover chunks'; END IF;
  END; $big$; ROLLBACK;`,stdio:['pipe','inherit','inherit']});

console.log('Verified PostgreSQL round',n,'events',big.entitlements.length,'entitlements',parts.length,'parts');
}

import {previewWalletClaims} from '../src/lib/rewards/multilevelWalletClaimsPreview.ts';
const schema=readFileSync(new URL('../docs/staged-sql/20261218_multilevel_wallet_preview_v2.sql',import.meta.url),'utf8');
execFileSync('psql',localArgs,{input:schema,stdio:['pipe','inherit','inherit']});
const scope={network:'testnet',roundId:992131};
const who=i=>'0x'+String(i).padStart(40,'0');
const offsets=[{...scope,wallet:who(2),outstandingWei:'101'},{...scope,wallet:who(3),outstandingWei:'999'}];
const initial=JSON.parse(execFileSync('psql',localArgs,{encoding:'utf8',
  input:setup+activity+"SELECT public.multilevel_preview_round_input_v1('testnet',992131); ROLLBACK;"}));
const manifest=buildMultilevelSettlementManifest(initial);
const expected=previewWalletClaims(scope,manifest,offsets);
const walletSetup=setup+activity+`
 SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992131,:'manifest'::jsonb);
 INSERT INTO veinvite_multilevel_staging.debts_v2 VALUES ('testnet','${who(2)}',101),('testnet','${who(3)}',999);
`;
const openWallet="SELECT veinvite_multilevel_staging.open_wallet_round_v2('testnet',992131,now()-interval '1 hour',now()+interval '1 hour');";
const walletArgs=[...localArgs,'-v','manifest='+JSON.stringify(manifest)];
const actual=execFileSync('psql',walletArgs,{encoding:'utf8',input:walletSetup+openWallet+openWallet+`
 SELECT jsonb_agg(jsonb_build_object('wallet',wallet,'base',base::text,'parts',breakdown) ORDER BY wallet)
 FROM veinvite_multilevel_staging.wallet_claims_v2 WHERE round_id=992131;
 ROLLBACK;
`});
assert.deepEqual(JSON.parse(actual.trim().split('\n').at(-1)),expected.map(x=>({wallet:x.wallet,base:x.baseClaimWei,parts:x.breakdown})));
execFileSync('psql',walletArgs,{input:walletSetup+openWallet+`
 DO $w$
 DECLARE t timestamptz; x jsonb;
 BEGIN
  IF public.multilevel_preview_request_wallet_v2('testnet',992131,'${who(2)}')<>'RESERVED'
   THEN RAISE EXCEPTION 'Missing grouped claim'; END IF;
  IF public.multilevel_preview_request_wallet_v2('testnet',992131,'${who(2)}')<>'ALREADY_RECORDED'
   THEN RAISE EXCEPTION 'Duplicate grouped claim'; END IF;
  IF public.multilevel_preview_request_wallet_v2('testnet',992131,'${who(3)}')<>'UNAVAILABLE'
   THEN RAISE EXCEPTION 'Fully offset claim'; END IF;
  t:=clock_timestamp();
  PERFORM veinvite_multilevel_staging.confirm_wallet_v2('testnet',992131,'${who(2)}','synthetic',t);
  PERFORM veinvite_multilevel_staging.confirm_wallet_v2('testnet',992131,'${who(2)}','synthetic',t);
  x:=public.multilevel_preview_list_wallet_v2('testnet','${who(2)}');
  IF jsonb_array_length(x->0->'offers') IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'Expected three X offers'; END IF;
  t:=statement_timestamp()-interval '36 hours';
  UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET confirmed=t,requested=t-interval '1 minute' WHERE wallet='0x0000000000000000000000000000000000000002';
  IF public.multilevel_preview_observe_v2('testnet','0x0000000000000000000000000000000000000002',(x#>>'{0,offers,0,token}')::uuid,'123',t+interval '1 hour',true)<>'VERIFIED'
   THEN RAISE EXCEPTION 'Valid X post rejected'; END IF;
  IF public.multilevel_preview_observe_v2('testnet','0x0000000000000000000000000000000000000002',(x#>>'{0,offers,1,token}')::uuid,'123',t+interval '1 hour',true)<>'INVALID_POST'
   THEN RAISE EXCEPTION 'Cross-category reuse accepted'; END IF;
  IF public.multilevel_preview_observe_v2('testnet','0x0000000000000000000000000000000000000002',(x#>>'{0,offers,1,token}')::uuid,'456',t+interval '20 hours',true)<>'HOLDING'
   THEN RAISE EXCEPTION 'Early X approval'; END IF;
  IF public.multilevel_preview_observe_v2('testnet','0x0000000000000000000000000000000000000002',(x#>>'{0,offers,1,token}')::uuid,'456',t+interval '20 hours',false)<>'RETURNED'
   THEN RAISE EXCEPTION 'Invalid edit accepted'; END IF;
  UPDATE veinvite_multilevel_staging.wallet_rounds_v2 SET closes=statement_timestamp() WHERE round_id=992131;
  IF public.multilevel_preview_request_wallet_v2('testnet',992131,'${who(4)}')<>'UNAVAILABLE'
    THEN RAISE EXCEPTION 'Late claim accepted'; END IF;
  IF veinvite_multilevel_staging.close_wallet_round_v2('testnet',992131)<>135 THEN RAISE EXCEPTION 'Wrong return'; END IF;
  IF veinvite_multilevel_staging.close_wallet_round_v2('testnet',992131)<>0 THEN RAISE EXCEPTION 'Duplicate return'; END IF;
 END;
 $w$;
 ROLLBACK;
`,stdio:['pipe','inherit','inherit']});

execFileSync('psql',localArgs,{input:`BEGIN;
 INSERT INTO veinvite_multilevel_staging.pool_windows_v2 VALUES('testnet',130,now()-interval '1 hour',now()+interval '1 hour',1000);
 DO $d$
 BEGIN
  PERFORM public.multilevel_preview_visit_v2('testnet','${who(1)}','FULL','${who(2)}',130);
  PERFORM public.multilevel_preview_visit_v2('testnet','${who(1)}','FULL','${who(2)}',130);
  PERFORM public.multilevel_preview_visit_v2('testnet','${who(1)}','FULL','${who(3)}',130);
  IF public.multilevel_preview_visit_v2('testnet','${who(2)}','VISIT',NULL,NULL)<>1
   THEN RAISE EXCEPTION 'Duplicate visitor'; END IF;
  PERFORM public.multilevel_preview_visit_v2('testnet','${who(1)}','JOINED',NULL,NULL);
  PERFORM public.multilevel_preview_visit_v2('testnet','${who(1)}','FULL','${who(3)}',130);
  IF EXISTS(SELECT FROM veinvite_multilevel_staging.demand_v2) THEN RAISE EXCEPTION 'Stale full status'; END IF;
  PERFORM public.multilevel_preview_visit_v2('testnet','${who(4)}','FULL','${who(3)}',130);
  UPDATE veinvite_multilevel_staging.pool_windows_v2 SET round_id=131;
  IF public.multilevel_preview_visit_v2('testnet','${who(3)}','VISIT',NULL,NULL)<>1
    THEN RAISE EXCEPTION 'Premature expiry'; END IF;
  UPDATE veinvite_multilevel_staging.pool_windows_v2 SET round_id=132;
  PERFORM public.multilevel_preview_visit_v2('testnet','${who(4)}','VISIT',NULL,NULL);
  IF public.multilevel_preview_visit_v2('testnet','${who(3)}','VISIT',NULL,NULL)<>0
    THEN RAISE EXCEPTION 'Expired demand revived'; END IF;
 END; $d$; ROLLBACK;`,stdio:['pipe','inherit','inherit']});

const projectionTest=walletSetup+openWallet+`
 INSERT INTO veinvite_multilevel_staging.pool_windows_v2 VALUES('testnet',992131,now()-interval '1 hour',now()+interval '1 hour',1000);
 INSERT INTO veinvite_multilevel_staging.members_v2(network,wallet,inviter,first_round,blocked,country,chosen_language) VALUES
 ('testnet','${who(1)}',null,992120,false,'KR',null),
 ('testnet','${who(2)}','${who(1)}',992122,false,'KR',null),
 ('testnet','${who(3)}','${who(2)}',992122,true,null,null),
 ('testnet','${who(4)}','${who(3)}',992122,false,null,'ja'),
 ('testnet','${who(5)}','${who(4)}',992122,false,null,'en'),
 ('testnet','${who(6)}','${who(5)}',992131,false,'KR',null),
 ('testnet','${who(7)}','${who(6)}',992122,false,'KR',null);
 UPDATE veinvite_multilevel_staging.members_v2 SET country='JP' WHERE wallet='${who(2)}';
 SELECT veinvite_multilevel_staging.refresh_facts_v2();
 DO $projection$ DECLARE s jsonb; c jsonb; ranks jsonb;
 BEGIN
  s:=public.multilevel_preview_stats_v2('testnet','${who(1)}',false);
  IF jsonb_array_length(s->'levels') IS DISTINCT FROM 5 OR s#>>'{levels,0,estimate}' IS NOT NULL
   OR s#>>'{levels,1,blocked}' IS DISTINCT FROM '1' OR s#>>'{levels,2,active}' IS DISTINCT FROM '1'
   OR s#>>'{levels,4,eligible}' IS DISTINCT FROM '0'
   THEN RAISE EXCEPTION 'Incorrect network projection: %',s; END IF;
  c:=public.multilevel_preview_ranks_v2('testnet',true,false,'active',0);
  IF c#>>'{rows,0,id}' IS DISTINCT FROM 'KR' OR c#>>'{rows,0,active}' IS DISTINCT FROM '2'
   OR c#>>'{rows,1,rank}' IS DISTINCT FROM c#>>'{rows,2,rank}' OR c#>>'{rows,0,total}' IS NOT NULL
   THEN RAISE EXCEPTION 'Incorrect country projection: %',c; END IF;
  ranks:=public.multilevel_preview_ranks_v2('testnet',false,false,'total',0);
  IF ranks#>>'{rows,0,id}' IS DISTINCT FROM '${who(5)}' OR ranks#>>'{rows,0,invited}' IS DISTINCT FROM '1'
   THEN RAISE EXCEPTION 'Activity changed the leader: %',ranks; END IF;
 END; $projection$;
 ROLLBACK;`;
execFileSync('psql',walletArgs,{input:projectionTest,stdio:['pipe','inherit','inherit']});

const legacySetup=setup.replace('{"uplines"', '{"leaderOnly":true,"uplines"')+activity;
const legacyInput=JSON.parse(execFileSync('psql',localArgs,{encoding:'utf8',
  input:legacySetup+"SELECT public.multilevel_preview_round_input_v1('testnet',992131); ROLLBACK;"}));
const legacy=buildMultilevelSettlementManifest(legacyInput);
assert.equal(legacy.entitlements.filter(x=>x.category==='onboarding').length,0);
assert.equal(legacy.entitlements.filter(x=>x.category==='leader').length,1);
assert.equal(legacy.generalReturnNextWei,'600');
execFileSync('psql',[...localArgs,'-v','manifest='+JSON.stringify(legacy)],{input:legacySetup+
 "SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992131,:'manifest'::jsonb); ROLLBACK;",
 stdio:['pipe','inherit','inherit']});

const workers=readFileSync(new URL('../docs/staged-sql/20261220_multilevel_workers_preview_v2.sql',import.meta.url),'utf8');
execFileSync('psql',localArgs,{input:workers,stdio:['pipe','inherit','inherit']});
for(const suffix of ['preview_v2','fixture_test']){
  const file=new URL('../docs/staged-sql/20261220_multilevel_wallet_share_status_'+suffix+'.sql',import.meta.url);
  execFileSync('psql',localArgs,{input:readFileSync(file,'utf8'),stdio:['pipe','inherit','inherit']});
}
console.log('Verified wallet X queue, receipt, return and network isolation');
const nextEmpty=buildMultilevelSettlementManifest({roundId:992132,participantPoolWei:'1000',onboardingEvents:[],activeEvents:[]});
execFileSync('psql',[...walletArgs,'-v','emptyround='+JSON.stringify(nextEmpty)],{input:walletSetup+`
 INSERT INTO veinvite_multilevel_staging.pool_windows_v2 VALUES
 ('testnet',992132,now()-interval '2 days',now()+interval '1 hour',1000);
 DO $worker$
 DECLARE
  who text:='${who(2)}'; op text:='${who(9)}'; tx text:='0x'||repeat('a',64); h text:=repeat('b',64);
  ts bigint:=floor(extract(epoch FROM now()-interval '36 hours'));
  job jsonb; x jsonb; tick jsonb; k text; amount text;
 BEGIN
  IF public.multilevel_preview_next_transfer_v2('mainnet') IS NOT NULL OR
   has_function_privilege('anon','public.multilevel_preview_tick_v2(text)','EXECUTE')
   THEN RAISE EXCEPTION 'Unsafe permissions'; END IF;
  tick:=public.multilevel_preview_tick_v2('testnet');
  IF tick->>'state' IS DISTINCT FROM 'OPEN' OR tick->>'round' IS DISTINCT FROM '992131'
    THEN RAISE EXCEPTION 'Wrong claim round'; END IF;
  PERFORM public.multilevel_preview_tick_v2('testnet');
  -- Seed an earlier request before the worker runs. A retry must not enqueue twice.
  UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=to_timestamp(ts-30) WHERE wallet=who;
  IF public.multilevel_preview_request_wallet_v2('testnet',992131,who)<>'ALREADY_RECORDED'
   THEN RAISE EXCEPTION 'Missing request'; END IF;
  UPDATE veinvite_multilevel_staging.wallet_rounds_v2 SET closes=now();
  UPDATE veinvite_multilevel_staging.pool_windows_v2 SET closes=now();
  INSERT INTO veinvite_multilevel_staging.pool_windows_v2 VALUES ('testnet',992133,now(),now()+interval '7 days',0);
  tick:=public.multilevel_preview_tick_v2('testnet');
  IF tick->>'returned' IS DISTINCT FROM '135' OR tick->>'state' IS DISTINCT FROM 'WAITING_FOR_SEAL'
   THEN RAISE EXCEPTION 'Invalid expiry %',tick; END IF;
  IF public.multilevel_preview_tick_v2('testnet')->>'returned' IS DISTINCT FROM '0'
   OR (SELECT sum(f.amount) FROM veinvite_multilevel_staging.refunds_v2 f) IS DISTINCT FROM 135
   THEN RAISE EXCEPTION 'Refund repeated'; END IF;
  IF public.multilevel_preview_health_v2('testnet')->>'stalePayments' IS DISTINCT FROM '1'
   THEN RAISE EXCEPTION 'Missing delayed transfer alarm'; END IF;
  job:=public.multilevel_preview_next_transfer_v2('testnet');
  k:=job->>'key'; amount:=job->>'amount';
  IF job->>'component' IS DISTINCT FROM 'BASE' OR amount IS DISTINCT FROM '${expected.find(x=>x.wallet===who(2)).baseClaimWei}'
   THEN RAISE EXCEPTION 'Wrong payout'; END IF;
  IF public.multilevel_preview_journal_transfer_v2('testnet',k,tx,'0xab',op,h,7)<>'JOURNALED'
   THEN RAISE EXCEPTION 'Missing journal'; END IF;
  IF public.multilevel_preview_journal_transfer_v2('testnet',k,tx,'0xcd',op,h,7)<>'ALREADY_JOURNALED'
   OR public.multilevel_preview_next_transfer_v2('testnet')->>'raw' IS DISTINCT FROM '0xab'
   THEN RAISE EXCEPTION 'Replaced signed transaction'; END IF;
  BEGIN
   PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',k,tx,op,who,'0',h,8,9,ts);
   RAISE EXCEPTION 'Accepted wrong amount';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
   PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',k,tx,op,who,amount,h,8,7,ts);
   RAISE EXCEPTION 'Accepted unfinalized payment';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',k,tx,op,who,amount,h,8,9,ts);
  IF public.multilevel_preview_confirm_transfer_v2('testnet',k,tx,op,who,amount,h,8,9,ts)<>'ALREADY_CONFIRMED'
   THEN RAISE EXCEPTION 'Duplicate payment'; END IF;
  x:=public.multilevel_preview_due_x_v2('testnet');
  IF jsonb_array_length(x->'offers') IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'Missing offers'; END IF;
  IF public.multilevel_preview_due_x_v2('testnet') IS NOT NULL THEN RAISE EXCEPTION 'Duplicate lookup'; END IF;
  PERFORM public.multilevel_preview_observe_v2('testnet',who,(x#>>'{offers,0,token}')::uuid,'123',to_timestamp(ts+60),true);
  job:=public.multilevel_preview_next_transfer_v2('testnet');
  IF job->>'component' IS DISTINCT FROM 'X' OR job->>'key'=k THEN RAISE EXCEPTION 'Missing separate share'; END IF;
  IF (SELECT count(*) FROM veinvite_multilevel_staging.transfers_v2)<>2 THEN RAISE EXCEPTION 'Duplicate transfer'; END IF;
 END; $worker$;
 INSERT INTO veinvite_multilevel_staging.round_books(network,policy_version,round_id,participant_pool_wei,
  budget_onboarding_wei,budget_active_wei,budget_leader_wei) VALUES('testnet','multilevel-v1',992132,1000,600,300,100);
 SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992132,:'emptyround'::jsonb);
 INSERT INTO veinvite_multilevel_staging.fresh_v2 VALUES('testnet',992133,865,'synthetic-deposit');
 DO $fund$ BEGIN
  IF public.multilevel_preview_tick_v2('testnet')->>'funding' IS DISTINCT FROM 'FUNDED'
   THEN RAISE EXCEPTION 'No carry'; END IF;
  IF public.multilevel_preview_tick_v2('testnet')->>'funding' IS DISTINCT FROM 'ALREADY_FUNDED'
   THEN RAISE EXCEPTION 'Repeated allocation'; END IF;
  IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.round_books WHERE network='testnet' AND round_id=992133
    AND participant_pool_wei=2000 AND budget_onboarding_wei=1200 AND budget_active_wei=600 AND budget_leader_wei=200)
   OR public.multilevel_preview_pool_v2('testnet')->>'pool' IS DISTINCT FROM '2000'
   THEN RAISE EXCEPTION 'Incorrect general pool'; END IF;
  IF public.multilevel_preview_health_v2('testnet') IS DISTINCT FROM
    '{"funded":true,"opened":true,"stalePayments":0,"staleShares":2,"expiredClaims":0}'::jsonb
   THEN RAISE EXCEPTION 'Unexpected alarms %',public.multilevel_preview_health_v2('testnet'); END IF;
 END; $fund$;
 ROLLBACK;`,stdio:['pipe','inherit','inherit']});
console.log('Verified rollover, journal replay, receipt reconciliation and independent share queue');

execFileSync('psql',localArgs,{input:`BEGIN;
 DO $alarm$
 BEGIN
  IF public.multilevel_preview_alarm_v2('testnet',ARRAY['PAYMENT_DELAY','PAYMENT_DELAY'])
    IS DISTINCT FROM '{"raised":["PAYMENT_DELAY"],"resolved":[]}'::jsonb THEN RAISE EXCEPTION 'Missing alarm'; END IF;
  IF public.multilevel_preview_alarm_v2('testnet',ARRAY['PAYMENT_DELAY'])
    IS DISTINCT FROM '{"raised":[],"resolved":[]}'::jsonb THEN RAISE EXCEPTION 'Repeated alarm'; END IF;
  IF public.multilevel_preview_alarm_v2('testnet',ARRAY[]::text[])
    IS DISTINCT FROM '{"raised":[],"resolved":["PAYMENT_DELAY"]}'::jsonb THEN RAISE EXCEPTION 'Missing recovery'; END IF;
  BEGIN
   PERFORM public.multilevel_preview_alarm_v2('mainnet',ARRAY['PAYMENT_DELAY']);
   RAISE EXCEPTION 'Wrong network';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INVALID_ALARM' THEN RAISE; END IF; END;
 END; $alarm$; ROLLBACK;`,stdio:['pipe','inherit','inherit']});
console.log('Verified isolated alarm transitions and deduplication');

for(const suffix of ['preview_v2','fixture_test']){
  const file=new URL('../docs/staged-sql/20261220_multilevel_independent_transfers_'+suffix+'.sql',import.meta.url);
  execFileSync('psql',localArgs,{input:readFileSync(file,'utf8'),stdio:['pipe','inherit','inherit']});
}
console.log('Verified independent payouts, lease recovery, delayed finality and alert transitions');

for(const suffix of ['preview_v2','fixture_test']){
  const file=new URL('../docs/staged-sql/20261221_multilevel_x_evidence_'+suffix+'.sql',import.meta.url);
  execFileSync('psql',localArgs,{input:readFileSync(file,'utf8'),stdio:['pipe','inherit','inherit']});
}
console.log('Verified independent X windows, authenticated observations, recovery and refunds');

// Each run rolls back. In the second case the same X returns predate the window opening.
const splitSetup=readFileSync(new URL('../docs/staged-sql/20261221_multilevel_x_evidence_fixture_test.sql',import.meta.url),'utf8')
  .split('SELECT (SELECT count(*) FROM veinvite_multilevel_staging.refunds_v2) AS returned_legs')[0];
assert.ok(splitSetup.includes('END;\n$lifecycle$;')&&!splitSetup.includes('ROLLBACK;'));
const splitBook=buildMultilevelSettlementManifest({roundId:992218,participantPoolWei:'1000',onboardingEvents:[],activeEvents:[]});
for(const [opening,refund] of [["now()-interval '1 hour'",0],['clock_timestamp()',6]]){
  execFileSync('psql',[...localArgs,'-v','book='+JSON.stringify(splitBook)],{input:splitSetup+`
   INSERT INTO veinvite_multilevel_staging.round_books(network,policy_version,round_id,participant_pool_wei,
     budget_onboarding_wei,budget_active_wei,budget_leader_wei) VALUES('testnet','multilevel-v1',992218,1000,600,300,100);
   SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992218,:'book'::jsonb);
   INSERT INTO veinvite_multilevel_staging.pool_windows_v2 VALUES
     ('testnet',992219,${opening},now()+interval '6 days',0);
   INSERT INTO veinvite_multilevel_staging.fresh_v2 VALUES('testnet',992219,100,'test-split');
   DO $carry$ BEGIN
     IF veinvite_multilevel_staging.fund_v2('testnet',992219)<>'FUNDED'
     THEN RAISE EXCEPTION 'not funded'; END IF;
     IF veinvite_multilevel_staging.fund_v2('testnet',992219)<>'ALREADY_FUNDED'
      OR NOT EXISTS(SELECT FROM veinvite_multilevel_staging.funded_v2
       WHERE round_id=992219 AND expired=${refund} AND prior=1000 AND fresh=100)
      OR NOT EXISTS(SELECT FROM veinvite_multilevel_staging.pool_windows_v2
       WHERE round_id=992219 AND pool=1100+${refund})
     THEN RAISE EXCEPTION 'incorrect X carry'; END IF;
   END; $carry$; ROLLBACK;`,stdio:['pipe','inherit','inherit']});
}
console.log('Verified current pool protection and one-time X carry into the next allocation');

for (const suffix of ['preview_v2','fixture_test']) {
  const file=new URL('../docs/staged-sql/20261221_multilevel_pool_status_'+suffix+'.sql',import.meta.url);
  execFileSync('psql',localArgs,{input:readFileSync(file,'utf8'),stdio:['pipe','inherit','inherit']});
}
console.log('Verified pending, delayed, retry, carry, solvency and one-time pool publication');

const expiryFile=suffix=>readFileSync(new URL('../docs/staged-sql/20261221_multilevel_expiry_'+suffix+'.sql',import.meta.url),'utf8');
execFileSync('psql',localArgs,{input:expiryFile('preview_v2'),stdio:['pipe','inherit','inherit']});
for(const driver of ['watch','tick']){
  execFileSync('psql',[...walletArgs,'-v','emptyround='+JSON.stringify(nextEmpty)],{
    input:walletSetup+openWallet+`SET LOCAL qa.expiry_driver='${driver}';`+expiryFile('fixture_test'),
    stdio:['pipe','inherit','inherit'],
  });
}
console.log('Verified independent expiry, pending claims and exact credit after window recovery');

const viewsFile=suffix=>readFileSync(new URL('../docs/staged-sql/20261224_multilevel_round_views_'+suffix+'.sql',import.meta.url),'utf8');
execFileSync('psql',localArgs,{input:viewsFile('preview_v2'),stdio:['pipe','inherit','inherit']});
execFileSync('psql',[...walletArgs,'-v','emptyround='+JSON.stringify(nextEmpty)],{
  input:walletSetup+viewsFile('fixture_test'),stdio:['pipe','inherit','inherit']});
console.log('Verified home, network, rankings and claims against one ledger through a round change');

for(const name of ['20261119_multilevel_readonly_review_packets_preview_v1',
  '20261224_multilevel_legacy_overlap_preview_v2','20261224_multilevel_post_lock_preview_v2',
  '20261224_multilevel_legacy_overlap_fixture_test']){
  const file=new URL('../docs/staged-sql/'+name+'.sql',import.meta.url);
  execFileSync('psql',localArgs,{input:readFileSync(file,'utf8'),stdio:['pipe','inherit','inherit']});
}
console.log('Verified earlier missions and X posts cannot be rewarded twice');

for(const suffix of ['preview_v2','fixture_test']){
  const file=new URL('../docs/staged-sql/20261224_multilevel_reward_notice_'+suffix+'.sql',import.meta.url);
  execFileSync('psql',localArgs,{input:readFileSync(file,'utf8'),stdio:['pipe','inherit','inherit']});
}
console.log('Verified claim notice, single opening, confirmed payment history and paging');

for(const suffix of ['preview_v2','fixture_test']){
  const file=new URL('../docs/staged-sql/20261224_multilevel_share_search_'+suffix+'.sql',import.meta.url);
  execFileSync('psql',localArgs,{input:readFileSync(file,'utf8'),stdio:['pipe','inherit','inherit']});
}
execFileSync('psql',localArgs,{input:readFileSync(new URL('../docs/staged-sql/20261221_multilevel_x_evidence_fixture_test.sql',
  import.meta.url),'utf8'),stdio:['pipe','inherit','inherit']});
console.log('Verified fewer share searches with unchanged expiry, hold and return rules');

// Collect, re-check, promote and seal one round, then open its claims and fund the next pool.
const staged=name=>readFileSync(new URL('../docs/staged-sql/'+name+'.sql',import.meta.url),'utf8');
execFileSync('psql',localArgs,{stdio:['pipe','inherit','inherit'],input:`-- Only the columns the settlement reads. Skipped where the real tables already exist.
CREATE TABLE IF NOT EXISTS public.sybil_v2_wallet_restrictions(network text,wallet_address text,status text);
CREATE TABLE IF NOT EXISTS public.sybil_v2_referral_invalidations(network text,invitee_wallet text,status text);
CREATE TABLE IF NOT EXISTS public.sybil_v2_referral_assessments(network text,invite_code text,state text,revision bigint);
CREATE TABLE IF NOT EXISTS public.referral_activation_country_facts(source_invitation_id bigint,country_code text,country_source text);
CREATE TABLE IF NOT EXISTS public.referral_activation_language_facts(source_invitation_id bigint,language_code text,language_source text);
CREATE TABLE IF NOT EXISTS public.wallet_auth_sessions(wallet_address text,country_code text,country_source text,country_observed_at timestamptz);
CREATE TABLE IF NOT EXISTS public.referral_acquisition_country_facts(source_invitation_id bigint,country_code text,country_source text);
CREATE TABLE IF NOT EXISTS public.referral_country_recovery_facts(source_invitation_id bigint,country_code text,country_source text);
CREATE TABLE IF NOT EXISTS public.wallet_preferences(wallet_address text,language text);
ALTER TABLE public.invitations ADD COLUMN IF NOT EXISTS inviter_wallet text,ADD COLUMN IF NOT EXISTS sybil_status text,
 ADD COLUMN IF NOT EXISTS ineligible_at timestamptz;`});
for(const name of ['20261119_multilevel_review_accept_new_onboarding_preview_v1','20261225_multilevel_settlement_preview_v2'])
  execFileSync('psql',localArgs,{input:staged(name),stdio:['pipe','inherit','inherit']});
const settleFixture=staged('20261225_multilevel_settlement_fixture_test');
const settleNext=settleFixture.lastIndexOf('-- NEXT');
assert.ok(settleNext>0);
const settled=execFileSync('psql',localArgs,{encoding:'utf8',
  input:settleFixture.slice(0,settleNext)+"SELECT 'INPUT'||public.multilevel_preview_round_input_v1('testnet-staging',100)::text; ROLLBACK;"});
const settledRound=JSON.parse(settled.split('\n').find(line=>line.startsWith('INPUT')).slice(5));
const settledManifest=buildMultilevelSettlementManifest(settledRound);
// b earns the whole first level of c, a is no longer active, and a's share of b is returned.
assert.deepEqual(settledManifest.entitlements.map(e=>[e.category,e.level,e.grossWei]),
  [['onboarding',1,'420000'],['leader',0,'100000']]);
execFileSync('psql',[...localArgs,'-v','manifest='+JSON.stringify(settledManifest)],{stdio:['pipe','inherit','inherit'],
  input:settleFixture.slice(0,settleNext)+String.raw`
  SELECT set_config('qa.settled',:'manifest',true) IS NOT NULL;
  DO $seal$ DECLARE t jsonb; BEGIN
   IF public.multilevel_preview_rehearse_settlement_v1('testnet-staging',100,current_setting('qa.settled')::jsonb)
     <>'REHEARSAL_SEALED_NO_PAYOUT' THEN RAISE EXCEPTION 'NOT_SEALED'; END IF;
   IF public.multilevel_preview_settle_status_v2('testnet-staging')->>'phase'<>'IDLE' THEN RAISE EXCEPTION 'STILL_OPEN'; END IF;
  END $seal$;
  INSERT INTO veinvite_multilevel_staging.fresh_v2(network,round_id,amount,reference) VALUES('testnet-staging',101,500,'fixture-next');
  DO $open$ DECLARE t jsonb:=public.multilevel_preview_tick_v2('testnet-staging'); BEGIN
   IF t->>'state'<>'OPEN' OR (t->>'round')::int<>100 OR t->>'funding'<>'FUNDED' THEN RAISE EXCEPTION 'NOT_OPENED %',t; END IF;
   IF (SELECT concat_ws('|',wallet,gross) FROM veinvite_multilevel_staging.wallet_claims_v2 WHERE network='testnet-staging' AND round_id=100)
     <>pg_temp.w('b')||'|520000' THEN RAISE EXCEPTION 'WRONG_CLAIM'; END IF;
   -- 1,000,000 less 520,000 returns to the next pool with the new 500.
   IF (SELECT participant_pool_wei FROM veinvite_multilevel_staging.round_books WHERE network='testnet-staging' AND round_id=101)
     <>480500 THEN RAISE EXCEPTION 'NEXT_POOL'; END IF;
  END $open$;
  ROLLBACK;`});
execFileSync('psql',localArgs,{input:settleFixture,stdio:['pipe','inherit','inherit']});
console.log('Verified automatic settlement from round windows to sealed claims');

execFileSync('psql',localArgs,{input:staged('20261225_multilevel_live_results_preview_v2'),stdio:['pipe','inherit','inherit']});
execFileSync('psql',localArgs,{input:staged('20261225_multilevel_live_results_fixture_test'),stdio:['pipe','inherit','inherit']});
for(const suffix of ['preview_v2','fixture_test'])
  execFileSync('psql',localArgs,{input:staged('20261225_multilevel_place_fill_'+suffix),stdio:['pipe','inherit','inherit']});
execFileSync('psql',localArgs,{input:staged('20261226_multilevel_arrived_preview_v2'),stdio:['pipe','inherit','inherit']});
// Everything the running round showed before still holds, and an arrived payment shows on the claim card.
execFileSync('psql',localArgs,{input:staged('20261225_multilevel_live_results_fixture_test'),stdio:['pipe','inherit','inherit']});
// Invites from before the first five-level round stay in the rankings.
execFileSync('psql',localArgs,{stdio:['pipe','inherit','inherit'],input:`CREATE TABLE IF NOT EXISTS public.reward_recovery_settlements(
 network text,invite_code text,settlement_kind text);
CREATE OR REPLACE FUNCTION public.get_lifetime_recognized_referral_ranking_v3_internal(p_network text,p_round bigint)
 RETURNS TABLE(wallet_address text,total_reward_wei numeric) LANGUAGE sql STABLE AS 'SELECT NULL::text,0::numeric WHERE false';`});
for(const name of ['20261228_multilevel_existing_members_preview_v2','20261228_multilevel_existing_members_fixture_test',
  '20261225_multilevel_place_fill_fixture_test',
  // The amount seen before finality is only an addition: funding and round changes work as before.
  '20261229_multilevel_early_pool_preview_v2'])
  execFileSync('psql',localArgs,{input:staged(name),stdio:['pipe','inherit','inherit']});
execFileSync('psql',[...walletArgs,'-v','emptyround='+JSON.stringify(nextEmpty)],{
  input:walletSetup+viewsFile('fixture_test'),stdio:['pipe','inherit','inherit']});
// The settled projection is unchanged where no five-level round has started.
execFileSync('psql',walletArgs,{input:projectionTest,stdio:['pipe','inherit','inherit']});
console.log('Verified provisional results of a running round and payments awaiting finality');

// Sharing opens on arrival. The rules for holding, returning and paying it stay as they were.
for(const name of ['20261230_multilevel_share_on_arrival_preview_v2','20261230_multilevel_share_on_arrival_fixture_test',
  '20261221_multilevel_x_evidence_fixture_test'])
  execFileSync('psql',localArgs,{input:staged(name),stdio:['pipe','inherit','inherit']});
// Inviters get a country too, and everything the rankings showed before still holds.
for(const name of ['20261231_multilevel_inviter_place_preview_v2','20261231_multilevel_inviter_place_fixture_test',
  '20261225_multilevel_place_fill_fixture_test','20261228_multilevel_existing_members_fixture_test',
  '20261231_multilevel_totals_preview_v2','20261231_multilevel_totals_fixture_test',
  '20270101_multilevel_friend_activity_preview_v2','20270101_multilevel_friend_activity_fixture_test',
  // Applied twice on purpose: the file may be run again.
  '20270102_multilevel_every_login_place_preview_v2','20270102_multilevel_every_login_place_preview_v2',
  '20270102_multilevel_every_login_place_fixture_test',
  // Last: from here on the extra reward is one offer and one transfer for the round.
  '20270103_multilevel_one_share_preview_v2','20270103_multilevel_one_share_fixture_test'])
  execFileSync('psql',localArgs,{input:staged(name),stdio:['pipe','inherit','inherit']});
console.log('Verified sharing opens on arrival and settles only after finality');

// The final check and the application must agree on who can be the leader.
execFileSync('psql',localArgs,{input:staged('20261227_multilevel_leader_activity_preview_v2'),stdio:['pipe','inherit','inherit']});
assert.throws(()=>execFileSync('psql',localArgs,{input:staged('20261227_multilevel_leader_activity_preview_v2'),stdio:'pipe'}),
  /LEADER_ACTIVITY_ALREADY_APPLIED/);
// 0x…02 invited one person and is inactive, or invited three. 0x…08 invited one and was active.
const lead=(...events)=>{
  const quiet=setup.replaceAll('0002","active":true','0002","active":false')
    +activity.replace(/\n\('testnet','multilevel-v1',992131,'0x0{39}2'[^\n]*/,'')
    +`INSERT INTO veinvite_multilevel_staging.verified_round_activity(network,policy_version,round_id,wallet,chain_proof_fingerprint,review_reference)
      VALUES('testnet','multilevel-v1',992131,'0x${'0'.repeat(39)}8',repeat('8',64),'SYNTHETIC-TEST-ONLY-8');`
    +events.map(([actor,by,on,old])=>`INSERT INTO veinvite_multilevel_staging.verified_events(network,policy_version,round_id,event_key,event_kind,
      actor_wallet,first_onboarded_round_id,rewarded_dapp_round_id,proof_version,chain_proof_fingerprint,identity_clearance_ref,evidence)
      VALUES('testnet','multilevel-v1',992131,'lead_${actor}','ONBOARDING','0x'||repeat('${actor}',40),992131,992130,'fixture',repeat('${actor}',64),
      'lead-${actor}','{"uplines":[{"wallet":"0x${'0'.repeat(39)}${by}","active":${on}}]${old?',"leaderOnly":true':''}}');`).join('\n');
  const input=JSON.parse(execFileSync('psql',localArgs,{encoding:'utf8',
    input:quiet+"SELECT public.multilevel_preview_round_input_v1('testnet',992131); ROLLBACK;"}));
  const manifest=buildMultilevelSettlementManifest(input);
  const seal=m=>execFileSync('psql',[...localArgs,'-v','manifest='+JSON.stringify(m)],{stdio:'pipe',
    input:quiet+"SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992131,:'manifest'::jsonb); ROLLBACK;"});
  seal(manifest);
  // The old rule: the inactive inviter as the leader, or as one more leader. The ledger refuses it.
  const inactive={...input,onboardingEvents:input.onboardingEvents.map(e=>({...e,uplines:e.uplines.map((u,i)=>i?u:{...u,active:true})}))};
  const old=buildMultilevelSettlementManifest(inactive),leader=x=>x.category==='leader';
  const swapped={...manifest,entitlements:[...manifest.entitlements.filter(x=>!leader(x)),...old.entitlements.filter(leader)],
    generalReturnDetails:[...manifest.generalReturnDetails.filter(x=>!leader(x)),...old.generalReturnDetails.filter(leader)]};
  const sum=(rows,key)=>rows.reduce((n,x)=>n+BigInt(x[key]),0n).toString();
  swapped.grossEntitlementsWei=sum(swapped.entitlements,'grossWei');
  swapped.generalReturnNextWei=sum(swapped.generalReturnDetails,'amountWei');
  assert.throws(()=>seal(swapped),/MULTILEVEL_EXACT_(EMPTY_LEADER|LEADER_\w+)/);
  return manifest.entitlements.filter(leader).map(e=>[Number(e.recipientWallet),e.grossWei]);
};
assert.deepEqual(lead(),[]);
assert.deepEqual(lead(['a',2,false],['b',2,false],['e',8,true]),[[8,'100']]);
assert.deepEqual(lead(['a',2,false,true],['b',2,false,true],['e',8,true,true]),[[8,'100']]);
console.log('Verified only an inviter active in the round can be the leader, in the application and the ledger');

// Install the exact existing identity schema in the disposable service if the full legacy schema is absent.
const identityMigration=readFileSync(new URL('../supabase/migrations/20261009030000_add_x_promotion_post_verification_foundation_v1.sql',import.meta.url),'utf8');
const identitySchema=identityMigration.match(/create table if not exists public\.reward_x_promotion_x_identities \([\s\S]*?\n\);/i)?.[0];
assert.ok(identitySchema);
execFileSync('psql',localArgs,{input:identitySchema,stdio:['pipe','inherit','inherit']});
execFileSync('psql',localArgs,{input:readFileSync(new URL('../supabase/migrations/20261021124100_reward_x_promotion_oauth_proofs.sql',import.meta.url),'utf8'),stdio:['pipe','inherit','inherit']});
const payoutMigration=staged('20270105_multilevel_payout_recovery_preview_v2');
const exercisePayout=()=>{
  // Rehearse migration with an already-paid and an in-flight original journal, then roll it all back.
  const historical=`BEGIN;
    INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES('testnet',992250,now()-interval '1 day',now()+interval '1 day');
    INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
    SELECT 'testnet',992250,'0x'||repeat(i,40),60,0,54,6,
      '[{"category":"onboarding","baseClaimWei":"54","xShareHeldWei":"6"}]'::jsonb FROM unnest(ARRAY['e','f']) i;
    UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=now()-interval '1 hour'
     WHERE network='testnet' AND round_id=992250;
    DO $$ DECLARE job jsonb; i integer; tx text; op text:='0x'||repeat('d',40); h text:=repeat('c',64);
    BEGIN
      FOR i IN 1..2 LOOP
        job:=public.multilevel_preview_take_transfer_v2('testnet','SEND');
        tx:='0x'||repeat(i::text,64);
        IF public.multilevel_preview_commit_send_v2('testnet',job->>'key',(job->>'lease')::uuid,tx,'0xab',op,h,7)<>'JOURNALED'
        THEN RAISE EXCEPTION 'HISTORICAL_JOURNAL_FAILED'; END IF;
        IF i=1 THEN
          PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',job->>'key',tx,op,job->>'wallet',
            '54',h,8,9,floor(extract(epoch FROM now()-interval '1 minute'))::bigint);
        END IF;
      END LOOP;
    END $$;
    ${payoutMigration.replace(/^BEGIN;\s*$/m,'').replace(/^COMMIT;\s*$/m,'')}
    DO $$ DECLARE job jsonb; k uuid;
    BEGIN
      IF (SELECT count(*) FROM veinvite_multilevel_staging.payout_attempts_v2 a
           JOIN veinvite_multilevel_staging.transfers_v2 t USING(id) WHERE t.round_id=992250)<>2
        OR EXISTS(SELECT FROM veinvite_multilevel_staging.payout_attempts_v2 a
           JOIN veinvite_multilevel_staging.journal_v2 j USING(id)
           WHERE a.seq<>1 OR (a.tx,a.raw,a.signer,a.hash,a.checkpoint) IS DISTINCT FROM (j.tx,j.raw,j.signer,j.hash,j.checkpoint))
        OR (SELECT count(*) FROM veinvite_multilevel_staging.receipts_v2 r
           JOIN veinvite_multilevel_staging.transfers_v2 t USING(id) WHERE t.round_id=992250)<>1
      THEN RAISE EXCEPTION 'HISTORICAL_PAYOUT_CHANGED'; END IF;
      SELECT w.id INTO STRICT k FROM veinvite_multilevel_staging.transfer_work_v2 w
       JOIN veinvite_multilevel_staging.transfers_v2 t USING(id) WHERE t.round_id=992250;
      UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=k;
      job:=public.multilevel_preview_take_transfer_v2('testnet','CHECK');
      IF job->>'key' IS DISTINCT FROM k::text OR job->>'tx' IS DISTINCT FROM '0x'||repeat('2',64)
       OR job->>'raw' IS DISTINCT FROM '0xab' OR job->'priorAttempts' IS DISTINCT FROM '[]'::jsonb
      THEN RAISE EXCEPTION 'HISTORICAL_PENDING_NOT_RECOVERED'; END IF;
    END $$; ROLLBACK;`;
  execFileSync('psql',localArgs,{input:historical,stdio:['pipe','inherit','inherit']});
  console.log('Verified migration preserves pre-existing paid and pending journal entries');
  execFileSync('psql',localArgs,{input:payoutMigration,stdio:['pipe','inherit','inherit']});
  execFileSync('psql',localArgs,{input:staged('20270105_multilevel_payout_recovery_fixture_test'),stdio:['pipe','inherit','inherit']});
  assert.throws(()=>execFileSync('psql',localArgs,{input:payoutMigration,stdio:'pipe'}),/PAYOUT_RECOVERY_ALREADY_INSTALLED/);
};
// Both orders are exercised by the two PostgreSQL databases in Actions.
const settlementMigration=staged('20270106_multilevel_settlement_recovery_preview_v2');
assert.throws(()=>execFileSync('psql',localArgs,{input:settlementMigration,stdio:'pipe'}),/SETTLEMENT_RECOVERY_SCHEMA_DRIFT/);
const exerciseSettlementRecovery=()=>{
  execFileSync('psql',localArgs,{input:settlementMigration,stdio:['pipe','inherit','inherit']});
  execFileSync('psql',localArgs,{input:staged('20270106_multilevel_settlement_recovery_fixture_test'),stdio:['pipe','inherit','inherit']});
  assert.throws(()=>execFileSync('psql',localArgs,{input:settlementMigration,stdio:'pipe'}),/SETTLEMENT_RECOVERY_ALREADY_INSTALLED/);
};
const payoutFirst=process.env.PGDATABASE!=='live_wording';
if(payoutFirst) {exercisePayout();exerciseSettlementRecovery();}
const connectionlessMigration=staged('20270104_multilevel_connectionless_share_preview_v2');
execFileSync('psql',localArgs,{input:connectionlessMigration,stdio:['pipe','inherit','inherit']});
execFileSync('psql',localArgs,{input:staged('20270104_multilevel_connectionless_share_fixture_test'),stdio:['pipe','inherit','inherit']});
assert.throws(()=>execFileSync('psql',localArgs,{input:connectionlessMigration,stdio:'pipe'}),
  /CONNECTIONLESS_SHARE_ALREADY_INSTALLED/);
console.log('Verified connectionless share ledger and repeat migration refusal');
if(!payoutFirst) {exercisePayout();exerciseSettlementRecovery();}
else execFileSync('psql',localArgs,{input:staged('20270105_multilevel_payout_recovery_fixture_test'),stdio:['pipe','inherit','inherit']});
execFileSync('psql',localArgs,{input:staged('20270106_multilevel_settlement_recovery_fixture_test'),stdio:['pipe','inherit','inherit']});
console.log('Verified late settlement recovery and both connectionless migration orders');
console.log('Verified payout recovery, immutable original journal, retry limit and repeat migration refusal');

// Only the disposable Actions PostgreSQL service sees committed synthetic seed data.
// Hold the first reservation open until the second session returns a different job.
if(process.env.GITHUB_ACTIONS==='true' && process.env.PGUSER==='postgres' && process.env.PGPASSWORD==='disposable'){
  const sql=input=>execFileSync('psql',localArgs,{input,encoding:'utf8',timeout:10000}).trim();
  // Same accepted recovery lease, two independent sessions: only one replacement can commit.
  sql(`BEGIN;
    INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES('testnet',992252,now()-interval '1 day',now()+interval '1 day');
    INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
    VALUES('testnet',992252,'0x'||repeat('9',40),60,0,54,6,'[{"category":"onboarding","baseClaimWei":"54","xShareHeldWei":"6"}]');
    UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=now()-interval '1 hour'
     WHERE network='testnet' AND round_id=992252;
    COMMIT;`);
  const initial=JSON.parse(sql("SELECT public.multilevel_preview_take_transfer_v2('testnet','SEND');"));
  const tx='0x'+'a'.repeat(64), op='0x'+'d'.repeat(40), h='b'.repeat(64);
  assert.equal(sql(`SELECT public.multilevel_preview_commit_send_v2('testnet','${initial.key}','${initial.lease}','${tx}','0xab','${op}','${h}',7);`),'JOURNALED');
  sql(`UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id='${initial.key}';`);
  const check=JSON.parse(sql("SELECT public.multilevel_preview_take_transfer_v2('testnet','CHECK');"));
  assert.equal(sql(`SELECT public.multilevel_preview_payout_observe_v2('testnet','${check.key}','${check.lease}',gen_random_uuid(),'${tx}','REVERTED',9,8);`),'READY');
  const replacement=letter=>`SELECT public.multilevel_preview_payout_retry_v2('testnet','${check.key}','${check.lease}','${tx}','0x${letter.repeat(64)}','0xcd','${op}','${h}',10);`;
  const recoverySession=()=>{
    const client=spawn('psql',localArgs,{env:{...process.env,PSQL_STREAM:'1'},stdio:['pipe','pipe','inherit'],timeout:15000});
    const output=createInterface({input:client.stdout})[Symbol.asyncIterator]();
    return {client,read:async()=> (await output.next()).value};
  };
  const r1=recoverySession(),r2=recoverySession();
  try {
    r1.client.stdin.write('BEGIN; '+replacement('b')+'\n');
    assert.equal(await r1.read(),'JOURNALED');
    r2.client.stdin.write('SELECT pg_backend_pid(); '+replacement('c')+'\n');
    const pid=await r2.read();
    assert.match(pid,/^\d+$/);
    r1.client.stdin.write(`SET LOCAL statement_timeout='5s';
      DO $$ BEGIN WHILE NOT (pg_backend_pid()=ANY(pg_blocking_pids(${pid}))) LOOP
      PERFORM pg_sleep(0.01); END LOOP; END $$;
      COMMIT; SELECT 'released';\n`);
    assert.equal(await r1.read(),'released');
    assert.equal(await r2.read(),'STALE');
  } finally {r1.client.stdin.end();r2.client.stdin.end()}
  assert.equal(sql(`SELECT count(*) FROM veinvite_multilevel_staging.payout_attempts_v2 WHERE id='${check.key}';`),'2');
  assert.equal(sql(`SELECT public.multilevel_preview_confirm_transfer_v2('testnet','${check.key}','0x${'b'.repeat(64)}','${op}','${initial.wallet}','54','${h}',11,12,floor(extract(epoch FROM now()))::bigint);`),'CONFIRMED');
  console.log('Verified two concurrent replacement requests cannot create two active transactions');
  sql(`BEGIN;
    INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES
     ('testnet',992216,now()-interval '1 day',now()+interval '1 day');
    INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
    SELECT 'testnet',992216,'0x'||repeat(i::text,40),60,0,54,6,
     '[{"category":"onboarding","baseClaimWei":"54","xShareHeldWei":"6"}]'::jsonb
    FROM generate_series(3,4) i;
    UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=now()
     WHERE network='testnet' AND round_id=992216;
    COMMIT;`);
  const take="SELECT public.multilevel_preview_take_transfer_v2('testnet','SEND')->>'key';";
  const first=spawn('psql',localArgs,{env:{...process.env,PSQL_STREAM:'1'},stdio:['pipe','pipe','inherit'],timeout:15000});
  const lines=createInterface({input:first.stdout});
  try {
    first.stdin.write('BEGIN; '+take+'\n');
    const {value:key}=await lines[Symbol.asyncIterator]().next();
    assert.match(key,/^[0-9a-f-]{36}$/);
    const other=sql("BEGIN; SET LOCAL lock_timeout='2s'; "+take+" ROLLBACK;");
    assert.match(other,/^[0-9a-f-]{36}$/);
    assert.notEqual(other,key);
    console.log('Two simultaneous database sessions reserved different transfers');
  } finally {
    lines.close();
    first.stdin.end('ROLLBACK;\n');
  }

  // A pre-deadline request can still own the claim row when the round closes.
  // Force a real lock wait, then check both outcomes of the request transaction.
  for (const [round,decision] of [[992217,'COMMIT'],[992218,'ROLLBACK']]) {
    const scope=`network='testnet-staging' AND round_id=${round}`;
    const request=`SELECT public.multilevel_preview_request_wallet_v2('testnet-staging',${round},'0x'||repeat('5',40));`;
    const tick="SELECT public.multilevel_preview_tick_v2('testnet-staging')->>'returned';";
    sql(`BEGIN;
      INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES
        ('testnet-staging',${round},now()-interval '1 hour',now()+interval '1 hour');
      INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
      SELECT 'testnet-staging',${round},'0x'||repeat(i::text,40),60,0,54,6,
        '[{"category":"onboarding","baseClaimWei":"54","xShareHeldWei":"6"}]'::jsonb
      FROM generate_series(5,6) i;
      COMMIT;`);
    const session=()=>{
      const client=spawn('psql',localArgs,{env:{...process.env,PSQL_STREAM:'1'},stdio:['pipe','pipe','inherit'],timeout:15000});
      const output=createInterface({input:client.stdout})[Symbol.asyncIterator]();
      return {client,read:async()=> (await output.next()).value};
    };
    const claimant=session(), closer=session();
    try {
      claimant.client.stdin.write('BEGIN; '+request+'\n');
      assert.equal(await claimant.read(),'RESERVED');
      sql(`BEGIN;
        UPDATE veinvite_multilevel_staging.wallet_rounds_v2 SET closes=statement_timestamp() WHERE ${scope};
        INSERT INTO veinvite_multilevel_staging.pool_windows_v2(network,round_id,opens,closes,pool)
          SELECT network,round_id+2,closes,closes+interval '7 days',0
          FROM veinvite_multilevel_staging.wallet_rounds_v2 WHERE ${scope};
        COMMIT;`);
      closer.client.stdin.write('SELECT pg_backend_pid(); '+tick+'\n');
      const pid=await closer.read();
      assert.match(pid,/^\d+$/);
      claimant.client.stdin.write(`SET LOCAL statement_timeout='5s';
        DO $$ BEGIN
          WHILE NOT (pg_backend_pid()=ANY(pg_blocking_pids(${pid}))) LOOP
            PERFORM pg_sleep(0.01);
          END LOOP;
        END $$;
        ${decision}; SELECT 'released';\n`);
      assert.equal(await claimant.read(),'released');
      const committed=decision==='COMMIT';
      assert.equal(await closer.read(),committed?'60':'120');
      assert.equal(sql(tick),'0');
      assert.equal(sql(request),committed?'ALREADY_RECORDED':'UNAVAILABLE');
      assert.equal(sql(`SELECT count(*),coalesce(sum(amount),0) FROM veinvite_multilevel_staging.transfers_v2 WHERE ${scope};`),
        committed?'1|54':'0|0');
      assert.equal(sql(`SELECT count(*),sum(amount) FROM veinvite_multilevel_staging.refunds_v2 WHERE ${scope};`),
        committed?'1|60':'2|120');
    } finally {
      claimant.client.stdin.end();
      closer.client.stdin.end();
    }
  }
  console.log('Verified expiry after concurrent claim commit and rollback');
}

// Two independent sessions cannot register distinct offers with the same account or the same post.
if(process.env.GITHUB_ACTIONS==='true' && process.env.PGUSER==='postgres' && process.env.PGPASSWORD==='disposable'){
  const sql=input=>execFileSync('psql',localArgs,{input,encoding:'utf8',timeout:10000}).trim();
  const round=992241;
  sql(`BEGIN;
    INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES('testnet',${round},now()-interval '1 day',now()+interval '1 day');
    INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown,requested)
    SELECT 'testnet',${round},'0x'||repeat(i::text,40),30,0,27,3,
      '[{"category":"active","baseClaimWei":"27","xShareHeldWei":"3"}]'::jsonb,now()-interval '2 hours'
    FROM generate_series(3,8) i;
    SELECT veinvite_multilevel_staging.confirm_wallet_v2('testnet',${round},wallet,'fixture-'||wallet,now()-interval '1 hour')
      FROM veinvite_multilevel_staging.wallet_claims_v2 WHERE network='testnet' AND round_id=${round};
    COMMIT;`);
  const query=(wallet,author,post)=>`SELECT public.multilevel_preview_connectionless_check_v1(network,wallet,token,'PUBLIC',NULL,'${post}','${author}',opened+interval '1 minute',repeat('a',64))
    FROM veinvite_multilevel_staging.offers_v2 WHERE network='testnet' AND round_id=${round} AND wallet='0x'||repeat('${wallet}',40);`;
  for(const [one,two] of [
    [query(3,'991','9911'),query(4,'991','9912')],
    [query(5,'992','9921'),query(6,'993','9921')],
    [query(7,'994','9941'),query(7,'995','9951')],
  ]){
    const session=()=>{
      const client=spawn('psql',localArgs,{env:{...process.env,PSQL_STREAM:'1'},stdio:['pipe','pipe','inherit'],timeout:15000});
      const lines=createInterface({input:client.stdout})[Symbol.asyncIterator]();
      return {client,read:async()=> (await lines.next()).value};
    };
    const first=session(),second=session();
    try {
      first.client.stdin.write('BEGIN; '+one+'\n');
      assert.equal(await first.read(),'HOLDING');
      second.client.stdin.write('SELECT pg_backend_pid(); '+two+'\n');
      const pid=await second.read();
      assert.match(pid,/^\d+$/);
      first.client.stdin.write(`SET LOCAL statement_timeout='5s';
        DO $$ BEGIN WHILE NOT (pg_backend_pid()=ANY(pg_blocking_pids(${pid}))) LOOP
          PERFORM pg_sleep(0.01); END LOOP; END $$;
        COMMIT; SELECT 'released';\n`);
      assert.equal(await first.read(),'released');
      assert.equal(await second.read(),'INVALID_POST');
    } finally { first.client.stdin.end();second.client.stdin.end(); }
  }
  console.log('Verified competing author and post registrations in independent PostgreSQL sessions');

  // Two simultaneous final checks of the same accepted post must enqueue exactly one X reward.
  sql(`BEGIN;
    UPDATE veinvite_multilevel_staging.offers_v2 SET opened=now()-interval '28 hours',posted=now()-interval '26 hours'
      WHERE network='testnet' AND round_id=${round} AND wallet='0x'||repeat('3',40);
    INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,observed)
      SELECT token,'PUBLIC',repeat('a',64),posted+interval '13 hours'
      FROM veinvite_multilevel_staging.offers_v2 WHERE network='testnet' AND round_id=${round} AND wallet='0x'||repeat('3',40);
    COMMIT;`);
  const finalCheck=`SELECT public.multilevel_preview_connectionless_check_v1(network,wallet,token,'PUBLIC',NULL,'9911','991',posted,repeat('a',64))
    FROM veinvite_multilevel_staging.offers_v2 WHERE network='testnet' AND round_id=${round} AND wallet='0x'||repeat('3',40);`;
  const finalSession=()=>{
    const client=spawn('psql',localArgs,{env:{...process.env,PSQL_STREAM:'1'},stdio:['pipe','pipe','inherit'],timeout:15000});
    const lines=createInterface({input:client.stdout})[Symbol.asyncIterator]();
    return {client,read:async()=> (await lines.next()).value};
  };
  const firstFinal=finalSession(),secondFinal=finalSession();
  try {
    firstFinal.client.stdin.write('BEGIN; '+finalCheck+'\n');
    assert.equal(await firstFinal.read(),'VERIFIED');
    secondFinal.client.stdin.write('SELECT pg_backend_pid(); '+finalCheck+'\n');
    const pid=await secondFinal.read();
    assert.match(pid,/^\d+$/);
    firstFinal.client.stdin.write(`SET LOCAL statement_timeout='5s';
      DO $verify_final$ BEGIN WHILE NOT (pg_backend_pid()=ANY(pg_blocking_pids(${pid}))) LOOP
        PERFORM pg_sleep(0.01); END LOOP; END $verify_final$;
      COMMIT; SELECT 'released';\n`);
    assert.equal(await firstFinal.read(),'released');
    assert.equal(await secondFinal.read(),'VERIFIED');
    assert.equal(sql(`SELECT count(*),coalesce(sum(amount),0) FROM veinvite_multilevel_staging.transfers_v2
      WHERE network='testnet' AND round_id=${round} AND wallet='0x'||repeat('3',40) AND leg='round';`),'1|3');
  } finally { firstFinal.client.stdin.end();secondFinal.client.stdin.end(); }
  console.log('Verified simultaneous final checks enqueue exactly one X reward');
}

