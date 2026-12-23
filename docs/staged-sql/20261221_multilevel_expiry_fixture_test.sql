-- Appended to the disposable wallet rehearsal. A full offset, a reserved wallet,
-- and three unrequested claims share one approved deadline.
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
DO $gap$
DECLARE net text:='testnet'; who text:='0x'||lpad('2',40,'0'); x jsonb; before_gap numeric;
BEGIN
 IF has_function_privilege('service_role','veinvite_multilevel_staging.expire_due_wallet_claims_v2(text)','EXECUTE')
 OR has_function_privilege('authenticated','public.multilevel_preview_tick_v2(text)','EXECUTE')
 OR has_function_privilege('anon','public.multilevel_preview_take_pool_v2(text)','EXECUTE')
 THEN RAISE EXCEPTION 'expiry permissions'; END IF;
 BEGIN
  PERFORM public.multilevel_preview_tick_v2('mainnet');
  RAISE EXCEPTION 'unexpected network';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DISABLED' THEN RAISE; END IF; END;
 IF public.multilevel_preview_request_wallet_v2(net,992131,who) IS DISTINCT FROM 'RESERVED'
 THEN RAISE EXCEPTION 'missing reservation'; END IF;
 IF public.multilevel_preview_request_wallet_v2(net,992131,who) IS DISTINCT FROM 'ALREADY_RECORDED'
 OR (SELECT count(*) FROM transfers_v2)<>1 THEN RAISE EXCEPTION 'duplicate request'; END IF;
 SELECT sum(base+held) INTO before_gap FROM wallet_claims_v2 WHERE requested IS NULL;
 IF before_gap IS DISTINCT FROM 135 OR NOT EXISTS(SELECT FROM wallet_claims_v2 WHERE base=0 AND deducted>0)
 THEN RAISE EXCEPTION 'bad expiry fixture %',before_gap; END IF;
 PERFORM public.multilevel_preview_take_pool_v2(net);
 IF EXISTS(SELECT FROM refunds_v2) THEN RAISE EXCEPTION 'early expiry'; END IF;
 UPDATE wallet_rounds_v2 SET closes=statement_timestamp() WHERE network=net AND round_id=992131;
 PERFORM public.multilevel_preview_take_pool_v2('testnet-staging');
 IF EXISTS(SELECT FROM refunds_v2) THEN RAISE EXCEPTION 'cross-network expiry'; END IF;
 IF public.multilevel_preview_health_v2(net)->>'expiredClaims' IS DISTINCT FROM '3'
 THEN RAISE EXCEPTION 'missing overdue count'; END IF;
 IF current_setting('qa.expiry_driver')='watch' THEN
   IF public.multilevel_preview_take_pool_v2(net)->>'phase' IS DISTINCT FROM 'WINDOW_REQUIRED'
   THEN RAISE EXCEPTION 'watcher guessed window'; END IF;
 ELSE
   x:=public.multilevel_preview_tick_v2(net);
   IF x IS DISTINCT FROM '{"state":"WINDOW_REQUIRED","returned":"135"}'::jsonb
   THEN RAISE EXCEPTION 'lost expiry %',x; END IF;
 END IF;
 x:=public.multilevel_preview_health_v2(net);
 IF x->>'funded' IS DISTINCT FROM 'false' OR x->>'opened' IS DISTINCT FROM 'false'
 OR x->>'expiredClaims' IS DISTINCT FROM '0' OR (SELECT sum(amount) FROM refunds_v2) IS DISTINCT FROM before_gap
 OR (SELECT count(*) FROM refunds_v2)<>3 OR EXISTS(SELECT FROM refunds_v2 WHERE wallet=who OR leg<>'BASE')
 OR EXISTS(SELECT FROM wallet_claims_v2 WHERE base=0 AND returned IS NOT NULL)
 OR EXISTS(SELECT FROM credit_v2) OR EXISTS(SELECT FROM fresh_v2)
 THEN RAISE EXCEPTION 'incorrect expiry during gap %',x; END IF;
 IF public.multilevel_preview_request_wallet_v2(net,992131,who) IS DISTINCT FROM 'ALREADY_RECORDED'
 OR public.multilevel_preview_request_wallet_v2(net,992131,'0x'||lpad('4',40,'0')) IS DISTINCT FROM 'UNAVAILABLE'
 OR public.multilevel_preview_list_wallet_v2(net,who)#>>'{0,state}' IS DISTINCT FROM 'RESERVED'
 OR (SELECT count(*) FROM transfers_v2)<>1 THEN RAISE EXCEPTION 'lost pending or reopened claim'; END IF;
 INSERT INTO pool_windows_v2 VALUES
  (net,992133,statement_timestamp(),now()+interval '6 days',0),
  (net,992134,statement_timestamp(),now()+interval '7 days',0);
 IF public.multilevel_preview_take_pool_v2(net)->>'phase' IS DISTINCT FROM 'WINDOW_REQUIRED'
 OR public.multilevel_preview_tick_v2(net) IS DISTINCT FROM '{"state":"WINDOW_REQUIRED","returned":"0"}'::jsonb
 OR EXISTS(SELECT FROM pool_checks_v2) THEN RAISE EXCEPTION 'ambiguous window accepted'; END IF;
 DELETE FROM pool_windows_v2 WHERE round_id=992134;
END;
$gap$;

INSERT INTO round_books(network,policy_version,round_id,participant_pool_wei,
 budget_onboarding_wei,budget_active_wei,budget_leader_wei) VALUES('testnet','multilevel-v1',992132,1000,600,300,100);
SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992132,:'emptyround'::jsonb);
DO $fund$
DECLARE job jsonb; result jsonb; due numeric; available numeric;
BEGIN
 SELECT sum(base+held) INTO STRICT due FROM wallet_claims_v2 WHERE requested IS NOT NULL;
 IF due IS NULL OR due<=0 THEN RAISE EXCEPTION 'missing pending liability'; END IF;
 -- The unrequested 135 and the empty 1000 enter once. The pending wallet stays fully protected.
 FOREACH available IN ARRAY ARRAY[2000+due-1,2000+due] LOOP
  UPDATE pool_checks_v2 SET checked=now()-interval '1 minute';
  job:=public.multilevel_preview_take_pool_v2('testnet');
  result:=public.multilevel_preview_finish_pool_v2('testnet',992133,(job->>'lease')::uuid,'VERIFIED',
    statement_timestamp(),'0x'||repeat('a',64)||':0','865',available::text);
  IF available<2000+due THEN
   IF result->>'phase' IS DISTINCT FROM 'REVIEW' OR EXISTS(SELECT FROM credit_v2)
     OR EXISTS(SELECT FROM fresh_v2) OR (SELECT sum(amount) FROM refunds_v2) IS DISTINCT FROM 135
   THEN RAISE EXCEPTION 'unbacked or lost return %',result; END IF;
  ELSIF result->>'phase' IS DISTINCT FROM 'READY' THEN RAISE EXCEPTION 'not funded %',result; END IF;
 END LOOP;
 IF public.multilevel_preview_tick_v2('testnet')->>'funding' IS DISTINCT FROM 'ALREADY_FUNDED'
 OR public.multilevel_preview_take_pool_v2('testnet')->>'phase' IS DISTINCT FROM 'READY'
 OR (SELECT count(*) FROM credit_v2 WHERE destination=992133)<>3
 OR (SELECT count(*) FROM refunds_v2)<>3 OR (SELECT count(*) FROM transfers_v2)<>1
 OR NOT EXISTS(SELECT FROM funded_v2 WHERE round_id=992133 AND expired=135 AND fresh=865 AND prior=1000)
 OR NOT EXISTS(SELECT FROM round_books WHERE round_id=992133 AND participant_pool_wei=2000
    AND budget_onboarding_wei=1200 AND budget_active_wei=600 AND budget_leader_wei=200)
 THEN RAISE EXCEPTION 'wrong rollover after window recovery'; END IF;
END;
$fund$;
ROLLBACK;
