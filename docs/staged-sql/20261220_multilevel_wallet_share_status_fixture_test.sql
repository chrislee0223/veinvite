-- Synthetic ledger only. Always roll back, including the timer and all receipts.
BEGIN;
DO $exercise$
DECLARE
 who text:='0x'||repeat('3',40); op text:='0x'||repeat('4',40);
 tx text:='0x'||repeat('5',64); h text:=repeat('6',64);
 ts bigint:=floor(extract(epoch FROM now()-interval '36 hours'));
 item jsonb; card jsonb; first uuid; second uuid; third uuid;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR
    EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_claims_v2)
 THEN RAISE EXCEPTION 'EXPECTED_EMPTY_PREVIEW'; END IF;
 IF has_function_privilege('authenticated','public.multilevel_preview_list_wallet_v2(text,text)','EXECUTE')
   OR has_function_privilege('anon','public.multilevel_preview_list_wallet_v2(text,text)','EXECUTE')
   OR NOT has_function_privilege('service_role','public.multilevel_preview_list_wallet_v2(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'UNSAFE_READER'; END IF;
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES
 ('testnet',992214,now()-interval '3 days',now()-interval '12 hours');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES('testnet',992214,who,60,0,54,6,
 '[{"category":"onboarding","baseClaimWei":"9","xShareHeldWei":"1"},
   {"category":"active","baseClaimWei":"18","xShareHeldWei":"2"},
   {"category":"leader","baseClaimWei":"27","xShareHeldWei":"3"}]');
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=to_timestamp(ts-5)
 WHERE network='testnet' AND round_id=992214 AND wallet=who;
 item:=public.multilevel_preview_next_transfer_v2('testnet');
 PERFORM public.multilevel_preview_journal_transfer_v2('testnet',item->>'key',tx,'0x11',op,h,7);
 PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',item->>'key',tx,op,who,'54',h,8,9,ts);
 card:=public.multilevel_preview_list_wallet_v2('testnet',who)->0;
 first:=(card#>>'{offers,0,token}')::uuid;
 second:=(card#>>'{offers,1,token}')::uuid;
 third:=(card#>>'{offers,2,token}')::uuid;
 PERFORM public.multilevel_preview_observe_v2('testnet',who,first,'101',to_timestamp(ts+1),true);
 PERFORM public.multilevel_preview_observe_v2('testnet',who,second,'102',to_timestamp(ts+72000),true);
 PERFORM public.multilevel_preview_observe_v2('testnet',who,third,'103',to_timestamp(ts+72000),true);
 PERFORM public.multilevel_preview_observe_v2('testnet',who,third,'103',to_timestamp(ts+72000),false);
 card:=public.multilevel_preview_list_wallet_v2('testnet',who)->0;
 IF card->'shareResults' IS DISTINCT FROM
   '[{"category":"onboarding","amount":"1","state":"QUEUED"},{"category":"leader","amount":"3","state":"RETURNED"}]'::jsonb
   OR card#>>'{offers,0,registeredPost}' IS DISTINCT FROM '102'
   OR jsonb_array_length(card->'offers') IS DISTINCT FROM 1
   OR public.multilevel_preview_list_wallet_v2('testnet',op)<>'[]'::jsonb
   OR public.multilevel_preview_list_wallet_v2('testnet-staging',who)<>'[]'::jsonb
   OR public.multilevel_preview_list_wallet_v2('mainnet',who)<>'[]'::jsonb
 THEN RAISE EXCEPTION 'INCORRECT_SHARE_QUEUE'; END IF;
END;
$exercise$;
-- The receipt must be at least as recent as the transfer, with whole-second timestamps.
SELECT pg_sleep(1.05);
DO $receipt$
DECLARE
 who text:='0x'||repeat('3',40); op text:='0x'||repeat('4',40);
 tx text:='0x'||repeat('7',64); h text:=repeat('8',64);
 ts bigint:=floor(extract(epoch FROM clock_timestamp()));
 item jsonb; card jsonb;
BEGIN
 item:=public.multilevel_preview_next_transfer_v2('testnet');
 PERFORM public.multilevel_preview_journal_transfer_v2('testnet',item->>'key',tx,'0x22',op,h,9);
 card:=public.multilevel_preview_list_wallet_v2('testnet',who)->0;
 IF card#>>'{shareResults,0,state}' IS DISTINCT FROM 'QUEUED' THEN RAISE EXCEPTION 'EARLY_PAYMENT'; END IF;
 PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',item->>'key',tx,op,who,'1',h,10,10,ts);
 IF public.multilevel_preview_confirm_transfer_v2('testnet',item->>'key',tx,op,who,'1',h,10,10,ts)
    IS DISTINCT FROM 'ALREADY_CONFIRMED' THEN RAISE EXCEPTION 'DUPLICATE_RECEIPT'; END IF;
 card:=public.multilevel_preview_list_wallet_v2('testnet',who)->0;
 IF card#>>'{shareResults,0,state}' IS DISTINCT FROM 'PAID'
   OR card#>>'{shareResults,1,state}' IS DISTINCT FROM 'RETURNED'
   OR card#>>'{offers,0,state}' IS DISTINCT FROM 'HOLDING'
   OR card->>'base' IS DISTINCT FROM '54'
   OR public.multilevel_preview_next_transfer_v2('testnet') IS NOT NULL
 THEN RAISE EXCEPTION 'CHECK_RECEIPT'; END IF;
END;
$receipt$;
ROLLBACK;
