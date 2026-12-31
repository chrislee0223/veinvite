-- Local synthetic claims only. The rollback preserves the original test data.
BEGIN;
DO $exercise$
DECLARE
 net text:='testnet'; who text:='0x'||repeat('3',40); op text:='0x'||repeat('a',40);
 h text:=repeat('6',64); job jsonb; k uuid; ticket uuid; execution uuid:=gen_random_uuid(); old_tx text; next_tx text;
 ts bigint:=floor(extract(epoch FROM now()-interval '1 hour')); n integer; first_receipt text; repeated_receipt text;
BEGIN
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,992251,now()-interval '1 day',now()+interval '1 day');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES(net,992251,who,60,0,54,6,'[{"category":"onboarding","baseClaimWei":"54","xShareHeldWei":"6"}]');
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=to_timestamp(ts-5)
 WHERE network=net AND round_id=992251 AND wallet=who;
 job:=public.multilevel_preview_take_transfer_v2(net,'SEND'); k:=(job->>'key')::uuid; ticket:=(job->>'lease')::uuid;
 old_tx:='0x'||repeat('1',64); next_tx:='0x'||repeat('2',64);
 IF public.multilevel_preview_commit_send_v2(net,k::text,ticket,old_tx,'0xab',op,h,7)<>'JOURNALED'
 THEN RAISE EXCEPTION 'FIRST_JOURNAL'; END IF;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=k;
 job:=public.multilevel_preview_take_transfer_v2(net,'CHECK'); ticket:=(job->>'lease')::uuid;
 IF job->>'recovery' IS DISTINCT FROM '1' OR job->>'tx' IS DISTINCT FROM old_tx
 THEN RAISE EXCEPTION 'NO_RECOVERY_CAPABILITY'; END IF;
 BEGIN
  PERFORM public.multilevel_preview_payout_observe_v2(net,k::text,ticket,execution,old_tx,'EXPIRED',40,40);
  RAISE EXCEPTION 'ACCEPTED_UNFINALIZED_EXPIRY';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF public.multilevel_preview_payout_retry_v2(net,k::text,ticket,old_tx,next_tx,'0xcd',op,h,50)<>'STALE'
 OR public.multilevel_preview_payout_observe_v2(net,k::text,ticket,execution,old_tx,'EXPIRED',41,40)<>'WAIT'
 OR public.multilevel_preview_payout_retry_v2(net,k::text,ticket,old_tx,next_tx,'0xcd',op,h,50)<>'STALE'
 THEN RAISE EXCEPTION 'EARLY_REPLACEMENT'; END IF;
 -- Age an independent synthetic observation without mutating evidence.
 INSERT INTO veinvite_multilevel_staging.payout_observations_v2 VALUES
 (k,1,gen_random_uuid(),gen_random_uuid(),'EXPIRED',41,40,clock_timestamp()-interval '1 minute');
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=k;
 job:=public.multilevel_preview_take_transfer_v2(net,'CHECK'); ticket:=(job->>'lease')::uuid;
 IF public.multilevel_preview_payout_observe_v2(net,k::text,ticket,execution,old_tx,'EXPIRED',42,40)<>'WAIT'
 THEN RAISE EXCEPTION 'SAME_EXECUTION_ACCEPTED'; END IF;
 execution:=gen_random_uuid();
 IF public.multilevel_preview_payout_observe_v2(net,k::text,ticket,execution,old_tx,'EXPIRED',42,40)<>'READY'
 OR public.multilevel_preview_payout_retry_v2(net,k::text,ticket,old_tx,next_tx,'0xcd',op,h,50)<>'JOURNALED'
 OR public.multilevel_preview_payout_retry_v2(net,k::text,ticket,old_tx,'0x'||repeat('3',64),'0xef',op,h,50)<>'STALE'
 THEN RAISE EXCEPTION 'REPLACEMENT_NOT_ATOMIC'; END IF;
 IF (SELECT tx FROM veinvite_multilevel_staging.journal_v2 WHERE id=k)<>old_tx
 OR (SELECT count(*) FROM veinvite_multilevel_staging.payout_dead_v2 WHERE id=k)<>1
 OR (SELECT count(*) FROM veinvite_multilevel_staging.payout_attempts_v2 WHERE id=k)<>2
 THEN RAISE EXCEPTION 'HISTORY_CHANGED'; END IF;
 BEGIN
  PERFORM public.multilevel_preview_confirm_transfer_v2(net,k::text,old_tx,op,who,'54',h,9,60,ts);
  RAISE EXCEPTION 'OLD_RECEIPT_ACCEPTED';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 first_receipt:=public.multilevel_preview_confirm_transfer_v2(net,k::text,next_tx,op,who,'54',h,51,60,ts);
 repeated_receipt:=public.multilevel_preview_confirm_transfer_v2(net,k::text,next_tx,op,who,'54',h,51,60,ts);
 IF first_receipt IS DISTINCT FROM 'CONFIRMED' OR repeated_receipt IS DISTINCT FROM 'ALREADY_CONFIRMED'
 OR (SELECT count(*) FROM veinvite_multilevel_staging.receipts_v2 WHERE id=k)<>1
 THEN RAISE EXCEPTION 'WRONG_RECEIPT % % %',first_receipt,repeated_receipt,(SELECT count(*) FROM veinvite_multilevel_staging.receipts_v2 WHERE id=k); END IF;
 IF public.multilevel_preview_history_v2(net,who,NULL)#>>'{rows,0,tx}' IS DISTINCT FROM next_tx
 THEN RAISE EXCEPTION 'WRONG_HISTORY'; END IF;
 -- Exercise the X transfer lane using a synthetic queued amount.
 INSERT INTO veinvite_multilevel_staging.transfers_v2(network,round_id,wallet,leg,amount,created)
 VALUES(net,992251,who,'round',6,to_timestamp(ts));
 job:=public.multilevel_preview_take_transfer_v2(net,'SEND'); k:=(job->>'key')::uuid; ticket:=(job->>'lease')::uuid;
 IF job->>'component' IS DISTINCT FROM 'X' THEN RAISE EXCEPTION 'NO_X_JOB'; END IF;
 old_tx:='0x'||repeat('4',64);
 IF public.multilevel_preview_commit_send_v2(net,k::text,ticket,old_tx,'0xab',op,h,7)<>'JOURNALED'
 THEN RAISE EXCEPTION 'X_JOURNAL'; END IF;
 FOR n IN 1..3 LOOP
  UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=k;
  job:=public.multilevel_preview_take_transfer_v2(net,'CHECK'); ticket:=(job->>'lease')::uuid;
  IF n=3 THEN
   IF public.multilevel_preview_payout_observe_v2(net,k::text,ticket,gen_random_uuid(),old_tx,'REVERTED',100+n*10,99+n*10)<>'HALTED'
   THEN RAISE EXCEPTION 'MISSING_REVERT_LIMIT'; END IF;
  ELSE
   IF public.multilevel_preview_payout_observe_v2(net,k::text,ticket,gen_random_uuid(),old_tx,'REVERTED',100+n*10,99+n*10)<>'READY'
   THEN RAISE EXCEPTION 'MISSING_REVERT_RETRY'; END IF;
   next_tx:='0x'||repeat((n+4)::text,64);
   IF public.multilevel_preview_payout_retry_v2(net,k::text,ticket,old_tx,next_tx,'0xcd',op,h,100+n*10)<>'JOURNALED'
   THEN RAISE EXCEPTION 'X_RETRY'; END IF;
   old_tx:=next_tx;
  END IF;
 END LOOP;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=k;
 IF public.multilevel_preview_take_transfer_v2(net,'CHECK') IS NOT NULL
 OR (SELECT count(*) FROM veinvite_multilevel_staging.payout_attempts_v2 WHERE id=k)<>3
 OR (SELECT count(*) FROM veinvite_multilevel_staging.payout_halts_v2 WHERE id=k)<>1
 THEN RAISE EXCEPTION 'HALTED_JOB_RESTARTED'; END IF;
 IF NOT (public.multilevel_preview_payment_watch_v2(net)->'raised' ? 'PAYOUT_RECOVERY_STOPPED')
 THEN RAISE EXCEPTION 'MISSING_PERSISTENT_RECOVERY_ALARM'; END IF;
 -- A previous success contradicting a death proof halts the current attempt, even without a final receipt.
 who:='0x'||repeat('4',40);
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES(net,992251,who,60,0,54,6,'[{"category":"onboarding","baseClaimWei":"54","xShareHeldWei":"6"}]');
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=to_timestamp(ts-5)
 WHERE network=net AND round_id=992251 AND wallet=who;
 job:=public.multilevel_preview_take_transfer_v2(net,'SEND'); k:=(job->>'key')::uuid; ticket:=(job->>'lease')::uuid;
 old_tx:='0x'||repeat('7',64); next_tx:='0x'||repeat('8',64);
 IF public.multilevel_preview_commit_send_v2(net,k::text,ticket,old_tx,'0xab',op,h,7)<>'JOURNALED'
 THEN RAISE EXCEPTION 'LATE_SUCCESS_JOURNAL'; END IF;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=k;
 job:=public.multilevel_preview_take_transfer_v2(net,'CHECK'); ticket:=(job->>'lease')::uuid;
 IF public.multilevel_preview_payout_observe_v2(net,k::text,ticket,gen_random_uuid(),old_tx,'REVERTED',9,8)<>'READY'
 OR public.multilevel_preview_payout_retry_v2(net,k::text,ticket,old_tx,next_tx,'0xcd',op,h,10)<>'JOURNALED'
 OR NOT public.multilevel_preview_payout_halt_v2(net,k::text,ticket,next_tx,old_tx)
 THEN RAISE EXCEPTION 'PRIOR_SUCCESS_NOT_HALTED'; END IF;
 BEGIN
  PERFORM public.multilevel_preview_confirm_transfer_v2(net,k::text,next_tx,op,who,'54',h,11,12,ts);
  RAISE EXCEPTION 'HALTED_CONFIRM_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'PAYOUT_HALTED' THEN RAISE; END IF; END;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=k;
 IF public.multilevel_preview_take_transfer_v2(net,'CHECK') IS NOT NULL
 OR EXISTS(SELECT FROM veinvite_multilevel_staging.receipts_v2 WHERE id=k)
 THEN RAISE EXCEPTION 'PRIOR_SUCCESS_PAID_AGAIN'; END IF;
END $exercise$;
ROLLBACK;
