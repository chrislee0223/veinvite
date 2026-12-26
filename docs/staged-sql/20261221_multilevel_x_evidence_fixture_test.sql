-- Synthetic ledger only. Always roll back, including the timer and all receipts.
BEGIN;
DO $exercise$
DECLARE
 who text:='0x'||repeat('3',40); op text:='0x'||repeat('4',40);
 tx text:='0x'||repeat('5',64); h text:=repeat('6',64);
 ts bigint:=floor(extract(epoch FROM now()-interval '36 hours'));
 net text:='testnet'; bind text:=repeat('a',64); sweep uuid; after_scan uuid;
 item jsonb; card jsonb; first uuid; second uuid; third uuid;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR
    EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_claims_v2)
 THEN RAISE EXCEPTION 'EXPECTED_EMPTY_PREVIEW'; END IF;
 IF has_function_privilege('service_role','public.multilevel_preview_observe_v2(text,text,uuid,text,timestamptz,boolean)','EXECUTE')
  OR has_function_privilege('service_role','veinvite_multilevel_staging.record_x_history_v2(text,uuid,text,text,timestamptz,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)','EXECUTE')
  OR has_function_privilege('anon','public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'BAD_GRANTS'; END IF;
 IF has_function_privilege('authenticated','public.multilevel_preview_list_wallet_v2(text,text)','EXECUTE')
   OR has_function_privilege('anon','public.multilevel_preview_list_wallet_v2(text,text)','EXECUTE')
   OR NOT has_function_privilege('service_role','public.multilevel_preview_list_wallet_v2(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'UNSAFE_READER'; END IF;
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES
 ('testnet',992217,now()-interval '3 days',now()-interval '12 hours');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES('testnet',992217,who,60,0,54,6,
 '[{"category":"onboarding","baseClaimWei":"9","xShareHeldWei":"1"},
   {"category":"active","baseClaimWei":"18","xShareHeldWei":"2"},
   {"category":"leader","baseClaimWei":"27","xShareHeldWei":"3"}]');
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=to_timestamp(ts-5)
 WHERE network='testnet' AND round_id=992217 AND wallet=who;
 item:=public.multilevel_preview_next_transfer_v2('testnet');
 PERFORM public.multilevel_preview_journal_transfer_v2('testnet',item->>'key',tx,'0x11',op,h,7);
 PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',item->>'key',tx,op,who,'54',h,8,9,ts);
 card:=public.multilevel_preview_list_wallet_v2('testnet',who)->0;
 first:=(card#>>'{offers,0,token}')::uuid;
 second:=(card#>>'{offers,1,token}')::uuid;
 third:=(card#>>'{offers,2,token}')::uuid;
 IF public.multilevel_preview_share_check_v2('mainnet',who,first,bind,'PUBLIC','101',to_timestamp(ts),NULL)<>'UNAVAILABLE'
 OR public.multilevel_preview_share_check_v2(net,op,first,bind,'PUBLIC','101',to_timestamp(ts),NULL)<>'UNAVAILABLE'
 OR public.multilevel_preview_share_check_v2(net,who,first,bind,'PUBLIC','101',to_timestamp(ts+86401),NULL)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'BOUNDARY_OR_ISOLATION'; END IF;
 item:=public.multilevel_preview_due_x_v2(net);
 sweep:=(item->>'scan')::uuid;
 IF sweep IS NULL OR jsonb_array_length(item->'offers')<>3 THEN RAISE EXCEPTION 'BAD_BATCH'; END IF;
 -- A post at hour 23 remains protected until hour 47, even after the round has closed.
 IF public.multilevel_preview_share_check_v2(net,who,first,bind,'PUBLIC','101',to_timestamp(ts+23*3600),sweep)<>'HOLDING'
   OR public.multilevel_preview_share_check_v2(net,who,first,bind,'PUBLIC','102',to_timestamp(ts+23*3600),NULL)<>'INVALID_POST'
   OR public.multilevel_preview_share_check_v2(net,who,first,bind,'ABSENT',NULL,NULL,sweep)<>'RETRY'
   OR public.multilevel_preview_share_check_v2(net,who,second,bind,'ABSENT',NULL,NULL,sweep)<>'RETRY'
   OR public.multilevel_preview_share_check_v2(net,who,second,bind,'ABSENT',NULL,NULL,sweep)<>'RETRY'
   OR public.multilevel_preview_share_check_v2(net,who,third,bind,'CANDIDATE',NULL,NULL,NULL)<>'RETRY'
   OR public.multilevel_preview_share_check_v2(net,who,third,bind,'ABSENT',NULL,NULL,sweep)<>'RETRY'
 THEN RAISE EXCEPTION 'EARLY_RETURN'; END IF;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.refunds_v2)
  OR EXISTS(SELECT FROM veinvite_multilevel_staging.transfers_v2 WHERE leg<>'BASE')
 THEN RAISE EXCEPTION 'TOUCHED_MONEY'; END IF;
 -- Add an earlier independent absence sample in the test ledger only. No real clock is changed.
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,scan_id,observed)
 VALUES(second,'ABSENT',bind,gen_random_uuid(),now()-interval '3 hours');
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=now()-interval '3 hours' WHERE token IN(first,second,third);
 item:=public.multilevel_preview_due_x_v2(net);
 after_scan:=(item->>'scan')::uuid;
 IF after_scan IS NULL OR after_scan=sweep OR
  public.multilevel_preview_share_check_v2(net,who,second,bind,'ABSENT',NULL,NULL,sweep)<>'RETRY' OR
  public.multilevel_preview_share_check_v2(net,who,second,repeat('e',64),'ABSENT',NULL,NULL,after_scan)<>'RETRY' OR
  public.multilevel_preview_share_check_v2(net,who,second,bind,'ABSENT',NULL,NULL,after_scan)<>'RETURNED' OR
  public.multilevel_preview_share_check_v2(net,who,second,bind,'ABSENT',NULL,NULL,after_scan)<>'RETURNED'
 THEN RAISE EXCEPTION 'ABSENCE_OR_REPLAY'; END IF;
 -- Late discovery alone never settles the claim. A deletion after the deadline cannot revoke it.
 IF public.multilevel_preview_share_check_v2(net,who,third,bind,'PUBLIC','103',to_timestamp(ts+1),after_scan)<>'HOLDING'
  OR veinvite_multilevel_staging.record_x_history_v2(net,third,'103','DELETED',to_timestamp(ts+86401),h)<>'OUTSIDE_WINDOW'
  OR veinvite_multilevel_staging.record_x_history_v2(net,third,'103','HISTORY',to_timestamp(ts+86401),h)<>'HOLDING'
  OR EXISTS(SELECT FROM veinvite_multilevel_staging.transfers_v2 WHERE leg<>'BASE')
 THEN RAISE EXCEPTION 'LATE_DISCOVERY'; END IF;
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=now()-interval '3 hours' WHERE token=third;
 sweep:=(public.multilevel_preview_due_x_v2(net)->>'scan')::uuid;
 IF public.multilevel_preview_share_check_v2(net,who,third,bind,'PUBLIC','103',to_timestamp(ts+1),sweep)<>'VERIFIED'
  OR public.multilevel_preview_share_check_v2(net,who,third,bind,'PUBLIC','103',to_timestamp(ts+1),sweep)<>'VERIFIED'
  OR public.multilevel_preview_share_check_v2(net,who,third,bind,'PRIVATE','103',to_timestamp(ts+1),sweep)<>'VERIFIED'
 THEN RAISE EXCEPTION 'FINAL_CHECK'; END IF;
 -- An authenticated early deletion prevents substitution, even if the link is later restored.
 IF veinvite_multilevel_staging.record_x_history_v2(net,first,'101','DELETED',to_timestamp(ts+23*3600+1),h)<>'RETURNED'
   OR public.multilevel_preview_share_check_v2(net,who,first,bind,'PUBLIC','104',to_timestamp(ts+23*3600),NULL)<>'RETURNED'
 THEN RAISE EXCEPTION 'REPLACED_DELETED'; END IF;
 card:=public.multilevel_preview_list_wallet_v2(net,who)->0;
 IF card->>'base' IS DISTINCT FROM '54' OR card->>'state' IS DISTINCT FROM 'CONFIRMED'
  OR card#>>'{shareResults,0,reason}' IS DISTINCT FROM 'DELETED'
  OR card#>>'{shareResults,1,reason}' IS DISTINCT FROM 'UNSHARED'
  OR card#>>'{shareResults,2,state}' IS DISTINCT FROM 'QUEUED'
  OR (SELECT count(*) FROM veinvite_multilevel_staging.transfers_v2 WHERE leg='leader')<>1
  OR (SELECT count(*) FROM veinvite_multilevel_staging.refunds_v2)<>2
  OR (SELECT sum(amount) FROM veinvite_multilevel_staging.refunds_v2)<>3
  OR (SELECT sum(amount) FROM veinvite_multilevel_staging.transfers_v2)<>57
 THEN RAISE EXCEPTION 'BROKEN_SPLIT'; END IF;
END;
$exercise$;
DO $lifecycle$
DECLARE
 who text:='0x'||repeat('7',40); op text:='0x'||repeat('4',40);
 tx text:='0x'||repeat('8',64); h text:=repeat('6',64);
 ts bigint:=floor(extract(epoch FROM now()-interval '36 hours'));
 net text:='testnet'; bind text:=repeat('a',64); sweep uuid; after_scan uuid;
 item jsonb; card jsonb; first uuid; second uuid; third uuid;
BEGIN
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES('testnet',992217,who,60,0,54,6,
 '[{"category":"onboarding","baseClaimWei":"9","xShareHeldWei":"1"},
   {"category":"active","baseClaimWei":"18","xShareHeldWei":"2"},
   {"category":"leader","baseClaimWei":"27","xShareHeldWei":"3"}]');
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=to_timestamp(ts-5)
 WHERE network='testnet' AND round_id=992217 AND wallet=who;
 item:=public.multilevel_preview_next_transfer_v2('testnet');
 PERFORM public.multilevel_preview_journal_transfer_v2('testnet',item->>'key',tx,'0x11',op,h,7);
 PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',item->>'key',tx,op,who,'54',h,8,9,ts);
 card:=public.multilevel_preview_list_wallet_v2('testnet',who)->0;
 first:=(card#>>'{offers,0,token}')::uuid;
 second:=(card#>>'{offers,1,token}')::uuid;
 third:=(card#>>'{offers,2,token}')::uuid;
 -- Commit early, then test the two independent violations and a timely post.
 PERFORM public.multilevel_preview_share_check_v2(net,who,first,bind,'PUBLIC','201',to_timestamp(ts+82800),NULL);
 PERFORM public.multilevel_preview_share_check_v2(net,who,second,bind,'PUBLIC','202',to_timestamp(ts+86400),NULL);
 PERFORM public.multilevel_preview_share_check_v2(net,who,third,bind,'PUBLIC','203',to_timestamp(ts+5),NULL);
 -- Seed a previously captured midpoint for the final check. The actual expiry clock is unchanged.
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,observed)
 VALUES(third,'PUBLIC',bind,to_timestamp(ts+54000));
 sweep:=(public.multilevel_preview_due_x_v2(net)->>'scan')::uuid;
 IF sweep IS NULL OR
  public.multilevel_preview_share_check_v2(net,who,first,bind,'PRIVATE','201',to_timestamp(ts+82800),sweep)<>'RETURNED' OR
  public.multilevel_preview_share_check_v2(net,who,second,bind,'EDITED','202',to_timestamp(ts+86400),sweep)<>'RETURNED' OR
  public.multilevel_preview_share_check_v2(net,who,third,bind,'PRIVATE','203',to_timestamp(ts+5),sweep)<>'RETRY' OR
  public.multilevel_preview_share_check_v2(net,who,third,bind,'PUBLIC','203',to_timestamp(ts+5),sweep)<>'VERIFIED'
 THEN RAISE EXCEPTION 'MIDPOINT_OR_VIOLATION'; END IF;
 card:=public.multilevel_preview_list_wallet_v2(net,who)->0;
 IF card#>>'{shareResults,0,reason}' IS DISTINCT FROM 'PRIVATE'
  OR card#>>'{shareResults,1,reason}' IS DISTINCT FROM 'EDITED'
  OR card#>>'{shareResults,2,state}' IS DISTINCT FROM 'QUEUED'
  OR (SELECT count(*) FROM veinvite_multilevel_staging.receipts_v2)<>2
  OR (SELECT sum(amount) FROM veinvite_multilevel_staging.refunds_v2)<>6
  OR (SELECT sum(amount) FROM veinvite_multilevel_staging.transfers_v2)<>114
 THEN RAISE EXCEPTION 'LEG_ISOLATION'; END IF;
END;
$lifecycle$;
SELECT (SELECT count(*) FROM veinvite_multilevel_staging.refunds_v2) AS returned_legs,
 (SELECT count(*) FROM veinvite_multilevel_staging.transfers_v2) AS transfer_legs;
ROLLBACK;
