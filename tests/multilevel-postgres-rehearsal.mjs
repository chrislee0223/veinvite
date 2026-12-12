// CI-only differential check against the disposable PostgreSQL service.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {buildMultilevelSettlementManifest} from '../src/lib/rewards/multilevelSettlementManifest.ts';

assert.equal(process.env.PGHOST,'localhost');
assert.equal(process.env.CI,'true');
const fixture=readFileSync(new URL('../docs/staged-sql/20261119_multilevel_atomic_rehearsal_fixture_test.sql',import.meta.url),'utf8');
const setup=fixture.slice(0,fixture.indexOf('DO $test$'));
const activity=fixture.match(/INSERT INTO veinvite_multilevel_staging\.verified_round_activity[^;]+;/u)?.[0];
assert.ok(activity && setup.includes('BEGIN;'));
const wallet=id=>'0x'+id.toString(16).padStart(40,'0');
const uplines=[2,3,4,5,6].map(id=>({wallet:wallet(id),active:true}));
for (const participantPoolWei of ['1000000000000000001','12345678901234567890129','1000000000000000099']) {
  const manifest=buildMultilevelSettlementManifest({
    roundId:992131,participantPoolWei,
    onboardingEvents:[{eventId:'new_1',actorWallet:wallet(1),proofId:'proof-on',uplines}],
    activeEvents:[{eventId:'active_1',actorWallet:wallet(7),proofId:'proof-active',uplines}],
  });
  const sql=setup+activity+String.raw`
    UPDATE veinvite_multilevel_staging.round_books
    SET participant_pool_wei=:'pool'::numeric,budget_onboarding_wei=div(:'pool'::numeric*60,100),
        budget_active_wei=div(:'pool'::numeric*30,100),budget_leader_wei=div(:'pool'::numeric*10,100),
        budget_dust_wei=:'pool'::numeric-div(:'pool'::numeric*60,100)
          -div(:'pool'::numeric*30,100)-div(:'pool'::numeric*10,100)
    WHERE network='testnet' AND round_id=992131;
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
  execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-v','pool='+participantPoolWei,
    '-v','manifest='+JSON.stringify(manifest)],{input:sql,stdio:['pipe','inherit','inherit']});
}
