-- Only synthetic data, no signer or provider. Rehearse A pending while B and C finish.
BEGIN;
DO $exercise$
DECLARE
 net text:='testnet'; op text:='0x'||repeat('a',40); h text:=repeat('6',64);
 ts bigint:=floor(extract(epoch FROM now()-interval '36 hours'));
 a jsonb; b jsonb; c jsonb; job jsonb; ticket uuid; who text; token uuid;
 tx text; alert jsonb; n int:=0;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(net) OR EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_claims_v2)
 THEN RAISE EXCEPTION 'EXPECTED_EMPTY_PREVIEW'; END IF;
 IF has_function_privilege('anon','public.multilevel_preview_take_transfer_v2(text,text)','EXECUTE')
   OR has_function_privilege('authenticated','public.multilevel_preview_take_transfer_v2(text,text)','EXECUTE')
   OR has_function_privilege('service_role','public.multilevel_preview_next_transfer_v2(text)','EXECUTE')
   OR has_function_privilege('service_role','public.multilevel_preview_journal_transfer_v2(text,text,text,text,text,text,bigint)','EXECUTE')
   OR NOT has_function_privilege('service_role','public.multilevel_preview_take_transfer_v2(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'UNSAFE_PRIVILEGES'; END IF;
 BEGIN
  PERFORM public.multilevel_preview_take_transfer_v2('mainnet','SEND');
  RAISE EXCEPTION 'WRONG_NETWORK';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DISABLED' THEN RAISE; END IF; END;
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,992215,now()-interval '3 days',now()+interval '1 day');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 SELECT net,992215,'0x'||repeat(i::text,40),60,0,54,6,
 '[{"category":"onboarding","baseClaimWei":"54","xShareHeldWei":"6"}]'::jsonb
 FROM generate_series(3,6) i;
 -- One eligible user has not requested a payout.
 PERFORM public.multilevel_preview_alarm_v2(net,ARRAY['X_DISABLED']);
 IF public.multilevel_preview_take_transfer_v2(net,'SEND') IS NOT NULL
 THEN RAISE EXCEPTION 'UNCLAIMED_QUEUED'; END IF;
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=to_timestamp(ts-5)
 WHERE network=net AND round_id=992215 AND wallet<>'0x'||repeat('6',40);
 alert:=public.multilevel_preview_payment_watch_v2(net);
 IF alert IS DISTINCT FROM '{"raised":["PAYMENT_DELAY"],"resolved":[]}'::jsonb
 OR public.multilevel_preview_alarm_v2(net,ARRAY['X_DISABLED']) IS DISTINCT FROM '{"raised":[],"resolved":[]}'::jsonb
 THEN RAISE EXCEPTION 'ALARM_TRANSITION %',alert; END IF;
 a:=public.multilevel_preview_take_transfer_v2(net,'SEND');
 b:=public.multilevel_preview_take_transfer_v2(net,'SEND');
 c:=public.multilevel_preview_take_transfer_v2(net,'SEND');
 IF a->>'outstanding' IS DISTINCT FROM '240' OR b IS NULL OR c IS NULL
   OR public.multilevel_preview_take_transfer_v2(net,'SEND') IS NOT NULL
   OR public.multilevel_preview_take_transfer_v2('testnet-staging','SEND') IS NOT NULL
 THEN RAISE EXCEPTION 'WRONG_RESERVATION'; END IF;
 -- C's sender disappears. The expired sender cannot journal or release its replacement.
 ticket:=(c->>'lease')::uuid;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE lease=ticket;
 c:=public.multilevel_preview_take_transfer_v2(net,'SEND');
 IF c IS NULL OR public.multilevel_preview_commit_send_v2(net,c->>'key',ticket,'0x'||repeat('b',64),'0xab',op,h,7)<>'STALE'
 OR public.multilevel_preview_release_transfer_v2(net,c->>'key',ticket)
 THEN RAISE EXCEPTION 'STALE_LEASE'; END IF;
 FOREACH job IN ARRAY ARRAY[a,b,c] LOOP
  n:=n+1;
  tx:='0x'||repeat(n::text,64);
  ticket:=(job->>'lease')::uuid;
  IF public.multilevel_preview_commit_send_v2(net,job->>'key',ticket,tx,'0xab',op,h,7)<>'JOURNALED'
   OR public.multilevel_preview_commit_send_v2(net,job->>'key',ticket,tx,'0xab',op,h,7)<>'STALE'
  THEN RAISE EXCEPTION 'DOUBLE_JOURNAL'; END IF;
  PERFORM public.multilevel_preview_release_transfer_v2(net,job->>'key',ticket);
  UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=(job->>'key')::uuid;
  job:=public.multilevel_preview_take_transfer_v2(net,'CHECK');
  IF job->>'state' IS DISTINCT FROM 'SUBMITTED' OR job->>'tx' IS DISTINCT FROM tx
  THEN RAISE EXCEPTION 'CHECK_ORDER'; END IF;
  IF n=1 THEN
   PERFORM public.multilevel_preview_release_transfer_v2(net,job->>'key',(job->>'lease')::uuid);
   CONTINUE;
  END IF;
  who:=job->>'wallet';
  PERFORM public.multilevel_preview_confirm_transfer_v2(net,job->>'key',tx,op,who,'54',h,8,9,ts);
  IF public.multilevel_preview_list_wallet_v2(net,who)#>>'{0,state}' IS DISTINCT FROM 'CONFIRMED'
   OR public.multilevel_preview_confirm_transfer_v2(net,job->>'key',tx,op,who,'54',h,8,9,ts)<>'ALREADY_CONFIRMED'
  THEN RAISE EXCEPTION 'BLOCKED_OR_DUPLICATED'; END IF;
 END LOOP;
 who:=a->>'wallet';
 IF public.multilevel_preview_list_wallet_v2(net,who)#>>'{0,state}' IS DISTINCT FROM 'RESERVED'
 OR public.multilevel_preview_take_transfer_v2(net,'CHECK') IS NOT NULL
 OR public.multilevel_preview_take_transfer_v2(net,'SEND') IS NOT NULL
 THEN RAISE EXCEPTION 'EARLY_PAYMENT_OR_RETRY'; END IF;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=clock_timestamp()-interval '1 second' WHERE id=(a->>'key')::uuid;
 job:=public.multilevel_preview_take_transfer_v2(net,'CHECK');
 IF job->>'raw' IS DISTINCT FROM '0xab' OR job->>'outstanding' IS DISTINCT FROM '132'
 THEN RAISE EXCEPTION 'RECOVERY'; END IF;
 BEGIN
  PERFORM public.multilevel_preview_confirm_transfer_v2(net,job->>'key',job->>'tx',op,who,'54',h,8,7,ts);
  RAISE EXCEPTION 'EARLY_FINALITY';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 PERFORM public.multilevel_preview_confirm_transfer_v2(net,job->>'key',job->>'tx',op,who,'54',h,8,9,ts);
 IF public.multilevel_preview_payment_watch_v2(net) IS DISTINCT FROM '{"raised":[],"resolved":["PAYMENT_DELAY"]}'::jsonb
   OR public.multilevel_preview_payment_watch_v2(net) IS DISTINCT FROM '{"raised":[],"resolved":[]}'::jsonb
   OR EXISTS(SELECT FROM veinvite_multilevel_staging.transfer_work_v2)
   OR (SELECT count(*) FROM veinvite_multilevel_staging.receipts_v2)<>3
 THEN RAISE EXCEPTION 'UNFINISHED'; END IF;
 token:=(public.multilevel_preview_list_wallet_v2(net,who)#>>'{0,offers,0,token}')::uuid;
 PERFORM public.multilevel_preview_observe_v2(net,who,token,'101',to_timestamp(ts+1),true);
 job:=public.multilevel_preview_take_transfer_v2(net,'SEND');
 IF job->>'component' IS DISTINCT FROM 'X' OR job->>'amount' IS DISTINCT FROM '6'
   OR public.multilevel_preview_payment_watch_v2(net) IS DISTINCT FROM '{"raised":[],"resolved":[]}'::jsonb
 THEN RAISE EXCEPTION 'X_QUEUE'; END IF;
END;
$exercise$;
SELECT count(*) AS synthetic_receipts FROM veinvite_multilevel_staging.receipts_v2;
ROLLBACK;
