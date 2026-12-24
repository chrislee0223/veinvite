-- Appended to the disposable wallet rehearsal, whose sealed round 992131 has recipients.
-- One simulated journey: deposit, claim, deadline, missing window, recovery. Every screen
-- must follow the same ledger, and an unknown amount must never be displayed as zero.
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
CREATE FUNCTION pg_temp.who(i integer) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||lpad(i::text,40,'0') $$;
-- Home, friend activity and rankings for the root wallet that has no joining record.
CREATE FUNCTION pg_temp.screens() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('home',public.multilevel_preview_pool_v2('testnet'),
  'friends',public.multilevel_preview_stats_v2('testnet',pg_temp.who(1),true),
  'ranks',public.multilevel_preview_ranks_v2('testnet',false,false,'total',0));
$$;
CREATE FUNCTION pg_temp.scan(phase text,balance numeric DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE job jsonb;
BEGIN
 UPDATE pool_checks_v2 SET checked=now()-interval '1 minute';
 job:=public.multilevel_preview_take_pool_v2('testnet');
 RETURN public.multilevel_preview_finish_pool_v2('testnet',(job->>'round')::bigint,(job->>'lease')::uuid,phase,
  CASE WHEN phase IN ('CONFIRMING','VERIFIED') THEN statement_timestamp() END,
  '0x'||repeat('c',64)||':0','865',balance::text);
END; $$;
INSERT INTO members_v2(network,wallet,inviter,first_round) VALUES
 ('testnet',pg_temp.who(2),pg_temp.who(1),992120),('testnet',pg_temp.who(3),pg_temp.who(2),992120);
INSERT INTO pool_windows_v2 VALUES('testnet',992132,now()-interval '1 minute',now()+interval '6 days',0);

DO $journey$
DECLARE s jsonb; x jsonb; phase text; owed numeric; unclaimed numeric;
BEGIN
 IF has_function_privilege('authenticated','public.multilevel_preview_facts_v2(text)','EXECUTE')
 OR has_function_privilege('service_role','veinvite_multilevel_staging.refresh_facts_v2()','EXECUTE')
 OR has_table_privilege('service_role','veinvite_multilevel_staging.facts_rounds_v2','SELECT')
 THEN RAISE EXCEPTION 'projection permissions'; END IF;
 BEGIN
  PERFORM public.multilevel_preview_facts_v2('mainnet'); RAISE EXCEPTION 'unexpected network';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DISABLED' THEN RAISE; END IF; END;

 -- A round without a projection is unknown. It is not a round without results.
 s:=pg_temp.screens();
 IF s->'ranks' IS DISTINCT FROM 'null'::jsonb OR s->'friends' IS DISTINCT FROM 'null'::jsonb
 THEN RAISE EXCEPTION 'uncovered round shown as empty %',s; END IF;
 IF public.multilevel_preview_facts_v2('testnet') IS DISTINCT FROM 'REFRESHED'
 OR public.multilevel_preview_facts_v2('testnet') IS DISTINCT FROM 'CURRENT'
 THEN RAISE EXCEPTION 'projection cadence'; END IF;
 UPDATE facts_rounds_v2 SET refreshed=now()-interval '26 minutes';
 IF public.multilevel_preview_facts_v2('testnet') IS DISTINCT FROM 'REFRESHED'
 THEN RAISE EXCEPTION 'projection never renewed'; END IF;

 -- Before the deposit, while confirming and after a failed read: no amount on any screen.
 FOREACH phase IN ARRAY ARRAY['ALLOCATION_PENDING','TRANSFER_REQUIRED','CONFIRMING','READ_FAILED'] LOOP
  x:=pg_temp.scan(phase);
  s:=pg_temp.screens();
  IF s#>'{home,pool}' IS DISTINCT FROM 'null'::jsonb OR s#>>'{home,state}'='READY'
  OR s#>>'{friends,poolState}' IS DISTINCT FROM s#>>'{home,state}'
  OR s#>'{friends,levels,0,estimate}' IS DISTINCT FROM 'null'::jsonb
  THEN RAISE EXCEPTION 'unconfirmed amount in % %',phase,s; END IF;
 END LOOP;
 IF pg_temp.scan('TRANSFER_REQUIRED')->>'phase' IS DISTINCT FROM 'REVIEW'
 THEN RAISE EXCEPTION 'asked for a second transfer'; END IF;
 IF EXISTS(SELECT FROM fresh_v2) OR EXISTS(SELECT FROM funded_v2) THEN RAISE EXCEPTION 'early funding'; END IF;

 x:=pg_temp.scan('VERIFIED',1000000);
 s:=pg_temp.screens();
 IF x->>'phase' IS DISTINCT FROM 'READY' OR s#>>'{home,state}' IS DISTINCT FROM 'READY'
 OR s#>>'{home,pool}' IS DISTINCT FROM (SELECT participant_pool_wei::text FROM round_books WHERE round_id=992132)
 OR s#>>'{friends,poolState}' IS DISTINCT FROM 'READY' OR s#>>'{friends,round}' IS DISTINCT FROM s#>>'{home,round}'
 OR s#>>'{friends,closes}' IS DISTINCT FROM s#>>'{home,closes}'
 OR s#>>'{friends,levels,0,total}' IS DISTINCT FROM '1' OR s#>>'{friends,levels,0,estimate}' IS DISTINCT FROM '0'
 THEN RAISE EXCEPTION 'screens disagree after confirmation %',s; END IF;

 -- The claim list carries the same deadline. One wallet requests and the rest do not.
 x:=public.multilevel_preview_list_wallet_v2('testnet',pg_temp.who(2));
 IF x#>>'{0,state}' IS DISTINCT FROM 'OPEN' OR x#>>'{0,round}' IS DISTINCT FROM '992131'
 OR x#>>'{0,closes}' IS DISTINCT FROM s#>>'{home,closes}'
 THEN RAISE EXCEPTION 'claim deadline %',x; END IF;
 PERFORM public.multilevel_preview_request_wallet_v2('testnet',992131,pg_temp.who(2));
 SELECT sum(base+held) FILTER(WHERE requested IS NOT NULL),sum(base+held) FILTER(WHERE requested IS NULL)
 INTO owed,unclaimed FROM wallet_claims_v2;
 IF owed IS NULL OR unclaimed IS NULL THEN RAISE EXCEPTION 'missing fixture claims'; END IF;

 -- The deadline passes and the next window is not registered yet.
 UPDATE wallet_rounds_v2 SET closes=statement_timestamp();
 UPDATE pool_windows_v2 SET closes=statement_timestamp();
 IF public.multilevel_preview_facts_v2('testnet') IS DISTINCT FROM 'WINDOW_REQUIRED'
 OR public.multilevel_preview_tick_v2('testnet') IS DISTINCT FROM
   jsonb_build_object('state','WINDOW_REQUIRED','returned',unclaimed::text)
 THEN RAISE EXCEPTION 'gap handling'; END IF;
 s:=pg_temp.screens();
 IF s->'home' IS DISTINCT FROM 'null'::jsonb OR s->'friends' IS DISTINCT FROM 'null'::jsonb
 OR s->'ranks' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'old round shown during gap %',s; END IF;
 IF public.multilevel_preview_list_wallet_v2('testnet',pg_temp.who(2))#>>'{0,state}' IS DISTINCT FROM 'RESERVED'
 OR public.multilevel_preview_list_wallet_v2('testnet',pg_temp.who(4)) IS DISTINCT FROM '[]'::jsonb
 OR public.multilevel_preview_request_wallet_v2('testnet',992131,pg_temp.who(4)) IS DISTINCT FROM 'UNAVAILABLE'
 THEN RAISE EXCEPTION 'claim after deadline'; END IF;

 -- Recovery starts from an unconfirmed pool. The earlier projection must not cover it.
 INSERT INTO pool_windows_v2 VALUES('testnet',992133,statement_timestamp(),now()+interval '7 days',0);
 s:=pg_temp.screens();
 IF s#>>'{home,round}' IS DISTINCT FROM '992133' OR s#>'{home,pool}' IS DISTINCT FROM 'null'::jsonb
 OR s->'ranks' IS DISTINCT FROM 'null'::jsonb OR s->'friends' IS DISTINCT FROM 'null'::jsonb
 THEN RAISE EXCEPTION 'stale round after recovery %',s; END IF;
 IF public.multilevel_preview_facts_v2('testnet') IS DISTINCT FROM 'REFRESHED'
 THEN RAISE EXCEPTION 'new round not refreshed'; END IF;
 IF (SELECT array_agg(round_id) FROM facts_rounds_v2) IS DISTINCT FROM ARRAY[992133::bigint]
 OR pg_temp.screens()#>>'{friends,round}' IS DISTINCT FROM '992133'
 THEN RAISE EXCEPTION 'new round not projected'; END IF;
 PERFORM set_config('qa.owed',owed::text,true),set_config('qa.unclaimed',unclaimed::text,true);
END;
$journey$;

DO $blocked$
DECLARE s jsonb;
BEGIN
 -- A blocked root stays withheld even before the next refresh.
 UPDATE members_v2 SET blocked=true WHERE wallet=pg_temp.who(2);
 IF public.multilevel_preview_stats_v2('testnet',pg_temp.who(2),true) IS NOT NULL
 THEN RAISE EXCEPTION 'blocked root exposed'; END IF;
 -- A failed later stage keeps the recorded return and never publishes the pool.
 s:=pg_temp.scan('VERIFIED',1000000);
 IF s->>'phase' IS DISTINCT FROM 'SETTLING' OR pg_temp.screens()#>'{home,pool}' IS DISTINCT FROM 'null'::jsonb
 OR (SELECT sum(amount) FROM refunds_v2)::text IS DISTINCT FROM current_setting('qa.unclaimed')
 OR (SELECT count(*) FROM transfers_v2)<>1
 THEN RAISE EXCEPTION 'unsettled pool published %',s; END IF;
 IF public.multilevel_preview_alarm_v2('testnet',ARRAY['FACTS_DELAY'])->'raised' IS DISTINCT FROM '["FACTS_DELAY"]'::jsonb
 THEN RAISE EXCEPTION 'missing projection alarm'; END IF;
END;
$blocked$;
ROLLBACK;
