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
