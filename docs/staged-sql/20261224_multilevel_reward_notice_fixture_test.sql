-- Only synthetic data, no signer or provider. Follow one notice from claim to payment history.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
DO $notice$
DECLARE
 net text:='testnet'; who text:='0x'||repeat('3',40); other text:='0x'||repeat('4',40);
 op text:='0x'||repeat('a',40); h text:=repeat('6',64);
 ts bigint:=floor(extract(epoch FROM now()-interval '36 hours'));
 x jsonb; job jsonb; tx text:='0x'||repeat('1',64); xtx text:='0x'||repeat('2',64); token uuid; n int;
 parts jsonb:='[{"category":"onboarding","baseClaimWei":"54","xShareHeldWei":"6"},
  {"category":"active","baseClaimWei":"9","xShareHeldWei":"1"},{"category":"leader","baseClaimWei":"0","xShareHeldWei":"0"}]';
BEGIN
 IF EXISTS(SELECT FROM wallet_claims_v2) THEN RAISE EXCEPTION 'EXPECTED_EMPTY_PREVIEW'; END IF;
 IF has_function_privilege('anon','public.multilevel_preview_history_v2(text,text,bigint)','EXECUTE')
 OR has_function_privilege('authenticated','public.multilevel_preview_notice_v2(text,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.multilevel_preview_notice_seen_v2(text,text,bigint)','EXECUTE')
 OR has_table_privilege('service_role','veinvite_multilevel_staging.notices_v2','SELECT')
 THEN RAISE EXCEPTION 'UNSAFE_PRIVILEGES'; END IF;

 INSERT INTO wallet_rounds_v2 VALUES(net,992215,now()-interval '3 days',now()+interval '1 day');
 INSERT INTO wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES(net,992215,who,70,0,63,7,parts),(net,992215,other,70,0,63,7,parts);
 x:=multilevel_preview_notice_v2(net,who);
 IF x->>'round' IS DISTINCT FROM '992215' OR x->>'base' IS DISTINCT FROM '63' OR x->'seen' IS DISTINCT FROM 'false'
 OR jsonb_array_length(x->'breakdown') IS DISTINCT FROM 2 OR x::text LIKE '%xShare%'
 OR (SELECT sum((i->>'baseClaimWei')::numeric) FROM jsonb_array_elements(x->'breakdown') i) IS DISTINCT FROM 63
 OR multilevel_preview_notice_v2('testnet-staging',who) IS NOT NULL OR multilevel_preview_notice_v2('mainnet',who) IS NOT NULL
 THEN RAISE EXCEPTION 'NOTICE %',x; END IF;

 -- Opening is recorded once for this wallet and round, from any device.
 PERFORM multilevel_preview_notice_seen_v2(net,who,992214);
 PERFORM multilevel_preview_notice_seen_v2(net,'0x'||repeat('9',40),992215);
 IF EXISTS(SELECT FROM notices_v2) THEN RAISE EXCEPTION 'SEEN_WITHOUT_NOTICE'; END IF;
 PERFORM multilevel_preview_notice_seen_v2(net,who,992215);
 PERFORM multilevel_preview_notice_seen_v2(net,who,992215);
 IF (SELECT count(*) FROM notices_v2) IS DISTINCT FROM 1
 OR multilevel_preview_notice_v2(net,who)->'seen' IS DISTINCT FROM 'true'
 OR multilevel_preview_notice_v2(net,other)->'seen' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'SEEN'; END IF;

 -- Requested, but not paid: no notice, and no payment in the history either.
 UPDATE wallet_claims_v2 SET requested=to_timestamp(ts-5) WHERE wallet=who;
 IF multilevel_preview_notice_v2(net,who) IS NOT NULL
 OR multilevel_preview_history_v2(net,who,NULL) IS DISTINCT FROM '{"rows":[],"next":null}'::jsonb
 THEN RAISE EXCEPTION 'REQUESTED'; END IF;
 PERFORM multilevel_preview_payment_watch_v2(net);
 job:=multilevel_preview_take_transfer_v2(net,'SEND');
 PERFORM multilevel_preview_commit_send_v2(net,job->>'key',(job->>'lease')::uuid,tx,'0xab',op,h,7);
 IF multilevel_preview_history_v2(net,who,NULL)#>'{rows,0}' IS NOT NULL THEN RAISE EXCEPTION 'UNCONFIRMED_SHOWN'; END IF;
 PERFORM multilevel_preview_confirm_transfer_v2(net,job->>'key',tx,op,who,'63',h,8,9,ts);
 x:=multilevel_preview_history_v2(net,who,NULL)#>'{rows,0}';
 IF x->>'tx' IS DISTINCT FROM tx OR x->>'base' IS DISTINCT FROM '63' OR x->>'received' IS DISTINCT FROM '63'
 OR (x->>'paidAt')::timestamptz IS DISTINCT FROM to_timestamp(ts) OR jsonb_array_length(x->'shares') IS DISTINCT FROM 2
 OR x#>>'{shares,0,state}' IS DISTINCT FROM 'PENDING' OR x::text LIKE '%token%'
 OR multilevel_preview_history_v2(net,other,NULL)->'rows' IS DISTINCT FROM '[]'::jsonb
 THEN RAISE EXCEPTION 'BASE_HISTORY %',x; END IF;

 -- A verified X share is added only after its own payment is confirmed.
 token:=(SELECT o.token FROM offers_v2 o WHERE o.wallet=who AND o.category='onboarding');
 PERFORM multilevel_preview_observe_v2(net,who,token,'101',to_timestamp(ts+1),true);
 job:=multilevel_preview_take_transfer_v2(net,'SEND');
 PERFORM multilevel_preview_commit_send_v2(net,job->>'key',(job->>'lease')::uuid,xtx,'0xab',op,h,7);
 IF multilevel_preview_history_v2(net,who,NULL)#>>'{rows,0,received}' IS DISTINCT FROM '63' THEN RAISE EXCEPTION 'EARLY_X'; END IF;
 PERFORM pg_sleep(1); -- A receipt cannot predate its queued payment, and chain time has whole seconds.
 PERFORM multilevel_preview_confirm_transfer_v2(net,job->>'key',xtx,op,who,'6',h,8,9,ceil(extract(epoch FROM statement_timestamp()))::bigint);
 x:=multilevel_preview_history_v2(net,who,NULL)#>'{rows,0}';
 IF x->>'received' IS DISTINCT FROM '69' OR x#>>'{shares,0,state}' IS DISTINCT FROM 'PAID'
 OR x#>>'{shares,0,tx}' IS DISTINCT FROM xtx OR x#>>'{shares,1,state}' IS DISTINCT FROM 'PENDING'
 OR x#>'{shares,1,tx}' IS DISTINCT FROM 'null'::jsonb
 THEN RAISE EXCEPTION 'X_HISTORY %',x; END IF;

 -- The deadline removes an unclaimed notice, also for a wallet that never opened it.
 UPDATE wallet_rounds_v2 SET closes=statement_timestamp();
 IF multilevel_preview_notice_v2(net,other) IS NOT NULL THEN RAISE EXCEPTION 'EXPIRED_NOTICE'; END IF;

 -- Older pages neither repeat nor skip a round, also when the page is exactly full.
 INSERT INTO wallet_rounds_v2 SELECT net,r,now()-interval '9 days',now()-interval '8 days' FROM generate_series(992195,992214) r;
 INSERT INTO wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown,requested,confirmed,receipt)
 SELECT net,r,other,10,0,10,0,'[{"category":"active","baseClaimWei":"10","xShareHeldWei":"0"}]',
  now()-interval '9 days',now()-interval '9 days','fixture'||r FROM generate_series(992195,992214) r;
 x:=multilevel_preview_history_v2(net,other,NULL); n:=jsonb_array_length(x->'rows');
 IF n IS DISTINCT FROM 10 OR x->>'next' IS DISTINCT FROM '992205' THEN RAISE EXCEPTION 'PAGE_1 %',x; END IF;
 x:=multilevel_preview_history_v2(net,other,(x->>'next')::bigint);
 IF jsonb_array_length(x->'rows') IS DISTINCT FROM 10 OR x#>>'{rows,0,round}' IS DISTINCT FROM '992204'
 OR x#>>'{rows,9,round}' IS DISTINCT FROM '992195' OR x->'next' IS DISTINCT FROM 'null'::jsonb
 THEN RAISE EXCEPTION 'PAGE_2 %',x; END IF;
END;
$notice$;
ROLLBACK;
