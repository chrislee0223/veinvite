-- Synthetic isolated ledger records; all changes are rolled back.
BEGIN;
CREATE FUNCTION pg_temp.seal_empty_recovery(net text,r bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 UPDATE veinvite_multilevel_staging.round_books SET lifecycle='FROZEN',input_fingerprint=repeat('f',64)
 WHERE network=net AND round_id=r AND policy_version='multilevel-v1';
 INSERT INTO veinvite_multilevel_staging.return_ledger(return_key,network,policy_version,source_round_id,destination_round_id,reason,category,amount_wei)
 SELECT 'recovery-'||r||'-'||v.category,net,'multilevel-v1',r,r+1,
   CASE WHEN v.category='general' THEN 'ROUNDING_DUST' ELSE 'EMPTY_CATEGORY_GENERAL' END,v.category,v.amount
 FROM veinvite_multilevel_staging.round_books b CROSS JOIN LATERAL
   (VALUES('onboarding',b.budget_onboarding_wei),('active',b.budget_active_wei),('leader',b.budget_leader_wei),('general',b.budget_dust_wei)) v(category,amount)
 WHERE b.network=net AND b.round_id=r AND b.policy_version='multilevel-v1' AND v.amount>0;
 UPDATE veinvite_multilevel_staging.round_books SET lifecycle='SEALED'
 WHERE network=net AND round_id=r AND policy_version='multilevel-v1';
END;
$$;
DO $exercise$
DECLARE net text:='testnet'; r bigint:=992700; t timestamptz:=statement_timestamp();
 job jsonb; result jsonb; ref1 text:='0x'||repeat('1',64)||':0'; ref2 text:='0x'||repeat('2',64)||':0';
BEGIN
 IF has_function_privilege('service_role','veinvite_multilevel_staging.approve_late_pool_v2(text,bigint,text,numeric)','EXECUTE')
 THEN RAISE EXCEPTION 'APP_CAN_APPROVE_FUNDING'; END IF;
 INSERT INTO veinvite_multilevel_staging.round_books(network,policy_version,round_id,participant_pool_wei,budget_onboarding_wei,budget_active_wei,budget_leader_wei)
 VALUES(net,'multilevel-v1',r-1,0,0,0,0);
 PERFORM pg_temp.seal_empty_recovery(net,r-1);
 INSERT INTO veinvite_multilevel_staging.pool_windows_v2 VALUES
 (net,r,t-interval '15 days',t-interval '8 days',0),
 (net,r+1,t-interval '8 days',t-interval '1 day',0),
 (net,r+2,t-interval '1 day',t+interval '6 days',0);
 job:=public.multilevel_preview_take_pool_v2(net);
 IF job->>'round' IS DISTINCT FROM r::text OR job->>'recovery' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'LATE_ROUND_NOT_PICKED %',job; END IF;
 result:=public.multilevel_preview_finish_pool_v2(net,r,(job->>'lease')::uuid,'VERIFIED',t-interval '14 days',ref1,'101','100000');
 IF result->>'phase' IS DISTINCT FROM 'READY' THEN RAISE EXCEPTION 'LATE_FUNDING_FAILED %',result; END IF;
 PERFORM pg_temp.seal_empty_recovery(net,r);
 job:=public.multilevel_preview_take_pool_v2(net);
 IF job->>'round' IS DISTINCT FROM (r+1)::text THEN RAISE EXCEPTION 'ROUND_ORDER %',job; END IF;
 BEGIN
  PERFORM veinvite_multilevel_staging.approve_late_pool_v2(net,r+1,ref1,101);
  RAISE EXCEPTION 'REUSED_TRANSFER_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INVALID_LATE_POOL_APPROVAL' THEN RAISE; END IF; END;
 PERFORM veinvite_multilevel_staging.approve_late_pool_v2(net,r+1,ref2,103);
 result:=public.multilevel_preview_finish_pool_v2(net,r+1,(job->>'lease')::uuid,'VERIFIED',t-interval '12 hours',ref2,'104','100000');
 IF result->>'phase' IS DISTINCT FROM 'REVIEW' THEN RAISE EXCEPTION 'ALLOCATION_CAP_BYPASSED'; END IF;
 UPDATE veinvite_multilevel_staging.pool_checks_v2 SET checked=t-interval '1 minute' WHERE network=net AND round_id=r+1;
 job:=public.multilevel_preview_take_pool_v2(net);
 IF job->>'approvedReference' IS DISTINCT FROM ref2 THEN RAISE EXCEPTION 'APPROVAL_NOT_READ'; END IF;
 result:=public.multilevel_preview_finish_pool_v2(net,r+1,(job->>'lease')::uuid,'VERIFIED',t-interval '12 hours',ref2,'103','100000');
 IF result->>'phase' IS DISTINCT FROM 'READY' OR NOT EXISTS(SELECT FROM veinvite_multilevel_staging.funded_v2
   WHERE network=net AND round_id=r+1 AND fresh=103 AND prior=101)
 THEN RAISE EXCEPTION 'APPROVED_LATE_FUNDING_FAILED %',result; END IF;
 IF (SELECT count(*) FROM veinvite_multilevel_staging.wallet_rounds_v2
   WHERE network=net AND round_id IN (r-1,r) AND closes>=opens+interval '7 days' AND opens>=t)<>2
 THEN RAISE EXCEPTION 'LATE_CLAIM_WINDOW_NOT_OPEN'; END IF;
 PERFORM pg_temp.seal_empty_recovery(net,r+1);
 job:=public.multilevel_preview_take_pool_v2(net);
 IF job->>'round' IS DISTINCT FROM (r+2)::text OR job->>'recovery' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'CURRENT_ROUND_NOT_REACHED %',job; END IF;
 result:=public.multilevel_preview_finish_pool_v2(net,r+2,(job->>'lease')::uuid,'VERIFIED',t-interval '12 hours','0x'||repeat('3',64)||':0','107','100000');
 IF result->>'phase' IS DISTINCT FROM 'READY'
 OR NOT EXISTS(SELECT FROM veinvite_multilevel_staging.funded_v2 WHERE network=net AND round_id=r+2 AND fresh=107 AND prior=204)
 OR (SELECT sum(fresh) FROM veinvite_multilevel_staging.funded_v2 WHERE network=net AND round_id BETWEEN r AND r+2)<>311
 OR public.multilevel_preview_health_v2(net)->>'opened' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'RECOVERED_ROUND_ACCOUNTING %',result; END IF;
 PERFORM public.multilevel_preview_tick_v2(net);
 IF (SELECT count(*) FROM veinvite_multilevel_staging.wallet_rounds_v2 WHERE network=net AND round_id BETWEEN r-1 AND r+1)<>3
 THEN RAISE EXCEPTION 'DUPLICATE_WALLET_ROUND'; END IF;
END $exercise$;
DO $expiry$
DECLARE net text:='testnet'; r bigint:=992710; t timestamptz:=statement_timestamp();
 a text:='0x'||repeat('a',40); b text:='0x'||repeat('b',40); n numeric;
BEGIN
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,r,t-interval '7 days',t-interval '10 seconds');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES(net,r,a,101,0,91,10,'[{"category":"onboarding","baseClaimWei":"91","xShareHeldWei":"10"}]'),
       (net,r,b,101,0,91,10,'[{"category":"onboarding","baseClaimWei":"91","xShareHeldWei":"10"}]');
 IF veinvite_multilevel_staging.expire_due_wallet_claims_v2(net)<>0
 OR veinvite_multilevel_staging.close_wallet_round_v2(net,r)<>0
 OR public.multilevel_preview_health_v2(net)->>'expiredClaims' IS DISTINCT FROM '0'
 OR public.multilevel_preview_list_wallet_v2(net,a)#>>'{0,awaitingBoundary}' IS DISTINCT FROM 'true'
 OR public.multilevel_preview_request_wallet_v2(net,r,a)<>'RESERVED'
 THEN RAISE EXCEPTION 'ESTIMATED_DEADLINE_CLOSED_CLAIM'; END IF;
 -- A later verified chain window, not the clock alone, authorizes the return.
 INSERT INTO veinvite_multilevel_staging.pool_windows_v2 VALUES(net,r+2,t-interval '5 seconds',t+interval '7 days',0);
 IF public.multilevel_preview_health_v2(net)->>'expiredClaims' IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'CONFIRMED_EXPIRY_NOT_REPORTED'; END IF;
 n:=veinvite_multilevel_staging.expire_due_wallet_claims_v2(net);
 IF n<>101 OR veinvite_multilevel_staging.expire_due_wallet_claims_v2(net)<>0
 OR public.multilevel_preview_request_wallet_v2(net,r,b)<>'UNAVAILABLE'
 OR public.multilevel_preview_request_wallet_v2(net,r,a)<>'ALREADY_RECORDED'
 OR (SELECT sum(amount) FROM veinvite_multilevel_staging.refunds_v2 WHERE network=net AND round_id=r)<>101
 OR (SELECT sum(base+held+deducted) FROM veinvite_multilevel_staging.wallet_claims_v2 WHERE network=net AND round_id=r)<>202
 THEN RAISE EXCEPTION 'INCORRECT_CONFIRMED_EXPIRY'; END IF;
END $expiry$;
DO $target$
DECLARE net text:='testnet'; r bigint:=992720; a text:='0x'||repeat('c',40);
 b text:='0x'||repeat('d',40); job jsonb; k uuid; ticket uuid; tx text:='0x'||repeat('7',64);
BEGIN
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,r,now()-interval '1 hour',now()+interval '7 days');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 SELECT net,r,w,101,0,91,10,'[{"category":"onboarding","baseClaimWei":"91","xShareHeldWei":"10"}]'::jsonb FROM unnest(ARRAY[a,b]) w;
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=now()-interval '1 minute' WHERE network=net AND round_id=r;
 job:=public.multilevel_preview_take_claim_transfer_v2(net,'SEND',r,b);
 k:=(job->>'key')::uuid; ticket:=(job->>'lease')::uuid;
 IF job->>'wallet' IS DISTINCT FROM b OR job->>'component' IS DISTINCT FROM 'BASE'
 OR job->>'recovery' IS DISTINCT FROM '1' OR job->'priorAttempts' IS DISTINCT FROM '[]'::jsonb
 OR public.multilevel_preview_take_claim_transfer_v2(net,'SEND',r,b) IS NOT NULL
 OR EXISTS(SELECT FROM veinvite_multilevel_staging.transfers_v2 q JOIN veinvite_multilevel_staging.transfer_work_v2 w USING(id)
    WHERE q.network=net AND q.round_id=r AND q.wallet=a AND w.lease IS NOT NULL)
 THEN RAISE EXCEPTION 'IMMEDIATE_TRANSFER_WRONG_SCOPE'; END IF;
 IF public.multilevel_preview_commit_send_v2(net,k::text,ticket,tx,'0xab','0x'||repeat('a',40),repeat('d',64),7)<>'JOURNALED'
 THEN RAISE EXCEPTION 'TARGET_NOT_JOURNALED'; END IF;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=k;
 job:=public.multilevel_preview_take_claim_transfer_v2(net,'CHECK',r,b);
 IF job->>'key' IS DISTINCT FROM k::text OR job->>'tx' IS DISTINCT FROM tx
 OR public.multilevel_preview_take_claim_transfer_v2(net,'CHECK',r,a) IS NOT NULL
 THEN RAISE EXCEPTION 'WRONG_IMMEDIATE_CHECK'; END IF;
END $target$;
DO $share$
DECLARE net text:='testnet'; r bigint:=992730; a text:='0x'||repeat('e',40); b text:='0x'||repeat('f',40);
 c text:='0x'||repeat('a',40); h text:=repeat('b',64); tok uuid; sweep uuid; t timestamptz:=clock_timestamp();
BEGIN
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,r,t-interval '5 days',t+interval '1 day');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 SELECT net,r,w,101,0,91,10,'[{"category":"onboarding","baseClaimWei":"91","xShareHeldWei":"10"}]'::jsonb FROM unnest(ARRAY[a,b,c]) w;
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=t-interval '4 days' WHERE network=net AND round_id=r;
 PERFORM veinvite_multilevel_staging.confirm_wallet_v2(net,r,a,'recovery-fixture-x-a',t-interval '3 days');
 PERFORM veinvite_multilevel_staging.confirm_wallet_v2(net,r,b,'recovery-fixture-x-b',t-interval '3 days');
 PERFORM veinvite_multilevel_staging.confirm_wallet_v2(net,r,c,'recovery-fixture-x-c',t-interval '3 days');
 SELECT token INTO STRICT tok FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=r AND wallet=a;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,observed,binding,scan_id) VALUES
 (tok,'CANDIDATE',t-interval '4 hours',h,gen_random_uuid()),
 (tok,'ABSENT',t-interval '2 hours',h,gen_random_uuid());
 sweep:=gen_random_uuid();
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=clock_timestamp(),scan_id=sweep WHERE token=tok;
 IF public.multilevel_preview_share_check_v2(net,a,tok,h,'ABSENT',NULL,NULL,sweep)<>'RETURNED'
 THEN RAISE EXCEPTION 'INVALIDATED_CANDIDATE_STUCK'; END IF;

 SELECT token INTO STRICT tok FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=r AND wallet=b;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,observed,binding,scan_id) VALUES
 (tok,'CANDIDATE',t-interval '5 hours',h,gen_random_uuid()),
 (tok,'ABSENT',t-interval '4 hours',h,gen_random_uuid());
 PERFORM public.multilevel_preview_share_check_v2(net,b,tok,h,'CANDIDATE',NULL,NULL,NULL);
 PERFORM public.multilevel_preview_share_check_v2(net,b,tok,h,'CANDIDATE',NULL,NULL,NULL);
 IF (SELECT count(*) FROM veinvite_multilevel_staging.x_evidence_v2 WHERE token=tok AND kind='CANDIDATE')<>3
 THEN RAISE EXCEPTION 'CANDIDATE_NOT_RECORDED'; END IF;
 sweep:=gen_random_uuid();
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=clock_timestamp(),scan_id=sweep WHERE token=tok;
 IF public.multilevel_preview_share_check_v2(net,b,tok,h,'ABSENT',NULL,NULL,sweep)<>'RETRY'
 OR public.multilevel_preview_share_check_v2(net,b,tok,h,'ABSENT',NULL,NULL,sweep)<>'RETRY'
 THEN RAISE EXCEPTION 'STALE_ABSENCES_USED'; END IF;
 -- A later valid in-window post is still eligible after ambiguous evidence.
 IF public.multilevel_preview_share_check_v2(net,b,tok,h,'PUBLIC','9927301',t-interval '3 days'+interval '1 hour',NULL)<>'HOLDING'
 THEN RAISE EXCEPTION 'VALID_POST_LOST'; END IF;

 SELECT token INTO STRICT tok FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=r AND wallet=c;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,observed,binding,scan_id) VALUES
 (tok,'CANDIDATE',t-interval '5 hours',h,gen_random_uuid()),
 (tok,'ABSENT',t-interval '4 hours',h,gen_random_uuid()),
 (tok,'CANDIDATE',t-interval '3 hours',h,gen_random_uuid()),
 (tok,'ABSENT',t-interval '2 hours',h,gen_random_uuid());
 sweep:=gen_random_uuid();
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=clock_timestamp(),scan_id=sweep WHERE token=tok;
 IF public.multilevel_preview_share_check_v2(net,c,tok,repeat('c',64),'ABSENT',NULL,NULL,sweep)<>'RETRY'
 OR public.multilevel_preview_share_check_v2(net,c,tok,h,'ABSENT',NULL,NULL,sweep)<>'RETURNED'
 THEN RAISE EXCEPTION 'REPEATED_CANDIDATE_NOT_RESOLVED'; END IF;
END $share$;
ROLLBACK;
