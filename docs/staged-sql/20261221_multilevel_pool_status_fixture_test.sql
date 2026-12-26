-- Synthetic records, including all accounting changes, roll back together.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
DO $guard$ BEGIN
 IF public.multilevel_preview_take_pool_v2('testnet')->>'phase' IS DISTINCT FROM 'WINDOW_REQUIRED'
 THEN RAISE EXCEPTION 'requires an empty preview'; END IF;
 IF has_function_privilege('authenticated','public.multilevel_preview_take_pool_v2(text)','EXECUTE')
 OR has_function_privilege('anon','public.multilevel_preview_finish_pool_v2(text,bigint,uuid,text,timestamptz,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'private job accessible'; END IF;
END; $guard$;
INSERT INTO pool_windows_v2 VALUES('testnet',992231,now()-interval '1 minute',now()+interval '6 days',0);
INSERT INTO members_v2(network,wallet,first_round) VALUES('testnet','0x'||repeat('a',40),992230);
REFRESH MATERIALIZED VIEW member_facts_v2;
REFRESH MATERIALIZED VIEW network_facts_v2;
CREATE FUNCTION pg_temp.scan(phase text, elapsed integer DEFAULT NULL, funds text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE job jsonb; ticket uuid; result jsonb;
BEGIN
 UPDATE pool_checks_v2 SET checked=now()-interval '1 minute' WHERE network='testnet' AND round_id=992231;
 job:=public.multilevel_preview_take_pool_v2('testnet');
 ticket:=(job->>'lease')::uuid;
 IF ticket IS NULL OR public.multilevel_preview_take_pool_v2('testnet')->>'phase' IS DISTINCT FROM 'BUSY'
 THEN RAISE EXCEPTION 'lease not exclusive %',job; END IF;
 result:=public.multilevel_preview_finish_pool_v2('testnet',992231,ticket,phase,
  now()-make_interval(mins=>elapsed),'0x'||repeat('1',64)||':0','10000',funds);
 IF public.multilevel_preview_finish_pool_v2('testnet',992231,ticket,'READ_FAILED',NULL,NULL,NULL,NULL)->>'phase'
 IS DISTINCT FROM 'STALE' THEN RAISE EXCEPTION 'reused lease'; END IF;
 RETURN result;
END; $$;
DO $pending$
DECLARE x jsonb; s jsonb;
BEGIN
 x:=public.multilevel_preview_pool_v2('testnet');
 s:=public.multilevel_preview_stats_v2('testnet','0x'||repeat('a',40),true);
 IF x->>'state' IS DISTINCT FROM 'CHECKING' OR x->'pool' IS DISTINCT FROM 'null'::jsonb
 OR s->>'poolState' IS DISTINCT FROM 'CHECKING' OR s#>'{levels,0,estimate}' IS DISTINCT FROM 'null'::jsonb
 THEN RAISE EXCEPTION 'unverified amount % %',x,s; END IF;
 PERFORM pg_temp.scan('READ_FAILED');
 IF public.multilevel_preview_pool_v2('testnet')->>'state' IS DISTINCT FROM 'RETRY'
 THEN RAISE EXCEPTION 'failed read shown as a pool'; END IF;
 IF pg_temp.scan('ALLOCATION_PENDING')->>'notice' IS DISTINCT FROM 'POOL_ALLOCATION_PENDING'
 THEN RAISE EXCEPTION 'allocation pending'; END IF;
 IF pg_temp.scan('TRANSFER_REQUIRED')->>'notice' IS DISTINCT FROM 'POOL_TRANSFER_REQUIRED'
 THEN RAISE EXCEPTION 'missing transfer reminder'; END IF;
 IF pg_temp.scan('TRANSFER_REQUIRED')->>'notice' IS NOT NULL THEN RAISE EXCEPTION 'duplicate reminder'; END IF;
 UPDATE pool_windows_v2 SET opens=now()-interval '1 hour' WHERE network='testnet' AND round_id=992231;
 BEGIN
  PERFORM pg_temp.scan('VERIFIED',61,'11000');
  RAISE EXCEPTION 'wrong-round transfer';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TRANSFER_OUTSIDE_ROUND' THEN RAISE; END IF; END;
 IF pg_temp.scan('CONFIRMING',6)->>'notice' IS DISTINCT FROM 'POOL_DELAY_5M'
 THEN RAISE EXCEPTION 'missing delay alert'; END IF;
 IF pg_temp.scan('TRANSFER_REQUIRED')->>'notice' IS NOT NULL THEN RAISE EXCEPTION 'repeat payment risk'; END IF;
 UPDATE pool_checks_v2 SET first_transfer=now()-interval '11 minutes' WHERE network='testnet' AND round_id=992231;
 x:=pg_temp.scan('VERIFIED',11,'11000');
 IF x->>'phase' IS DISTINCT FROM 'SETTLING' OR x->>'notice' IS DISTINCT FROM 'POOL_URGENT_10M'
 OR public.multilevel_preview_pool_v2('testnet')->>'state' IS DISTINCT FROM 'DELAYED'
 OR EXISTS(SELECT FROM fresh_v2) THEN RAISE EXCEPTION 'premature confirmation %',x; END IF;
 IF pg_temp.scan('VERIFIED',11,'11000')->>'notice' IS NOT NULL THEN RAISE EXCEPTION 'duplicate escalation'; END IF;
END; $pending$;
INSERT INTO round_books(network,policy_version,round_id,participant_pool_wei,
 budget_onboarding_wei,budget_active_wei,budget_leader_wei) VALUES('testnet','multilevel-v1',992230,1000,600,300,100);
SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992230,'{"roundId":992230,"budgetByCategoryWei":{"onboarding":"600","active":"300","leader":"100"},"entitlements":[],"categoryCarryNextWei":{"onboarding":"0","active":"0","leader":"0"},"generalReturnDetails":[{"returnId":"992230:onboarding:round:0:EMPTY_CATEGORY_GENERAL","category":"onboarding","reason":"EMPTY_CATEGORY_GENERAL","eventId":null,"level":0,"amountWei":"600"},{"returnId":"992230:active:round:0:EMPTY_CATEGORY_GENERAL","category":"active","reason":"EMPTY_CATEGORY_GENERAL","eventId":null,"level":0,"amountWei":"300"},{"returnId":"992230:leader:round:0:EMPTY_CATEGORY_GENERAL","category":"leader","reason":"EMPTY_CATEGORY_GENERAL","eventId":null,"level":0,"amountWei":"100"}],"generalReturnNextWei":"1000","grossEntitlementsWei":"0","totalBudgetWei":"1000","reconciled":true,"participantPoolWei":"1000","previousCategoryCarryWei":{"onboarding":"0","active":"0","leader":"0"},"qualifiedEvents":[]}'::jsonb);
DO $ready$
DECLARE x jsonb;
BEGIN
 x:=pg_temp.scan('VERIFIED',11,'10999');
 IF x->>'phase' IS DISTINCT FROM 'REVIEW' OR EXISTS(SELECT FROM fresh_v2)
 OR EXISTS(SELECT FROM funded_v2) OR EXISTS(SELECT FROM credit_v2)
 OR EXISTS(SELECT FROM wallet_rounds_v2 WHERE round_id=992230)
 THEN RAISE EXCEPTION 'insufficient backing %',x; END IF;
 x:=pg_temp.scan('VERIFIED',11,'11000');
 IF x->>'phase' IS DISTINCT FROM 'READY' OR x->>'notice' IS DISTINCT FROM 'POOL_READY'
 OR public.multilevel_preview_take_pool_v2('testnet')->>'phase' IS DISTINCT FROM 'READY'
 OR public.multilevel_preview_pool_v2('testnet')->>'pool' IS DISTINCT FROM '11000'
 OR public.multilevel_preview_stats_v2('testnet','0x'||repeat('a',40),true)->>'poolState' IS DISTINCT FROM 'READY'
 OR NOT EXISTS(SELECT FROM round_books WHERE round_id=992231 AND participant_pool_wei=11000
   AND budget_onboarding_wei=6600 AND budget_active_wei=3300 AND budget_leader_wei=1100)
 OR NOT EXISTS(SELECT FROM funded_v2 WHERE round_id=992231 AND fresh=10000 AND prior=1000 AND expired=0)
 THEN RAISE EXCEPTION 'wrong pool %',x; END IF;
END; $ready$;
SELECT public.multilevel_preview_pool_v2('testnet') AS verified_pool;
ROLLBACK;
