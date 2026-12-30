-- Synthetic ledger only. Always roll back.
BEGIN;
DO $one$
DECLARE
 who text:='0x'||repeat('3',40); other text:='0x'||repeat('8',40); op text:='0x'||repeat('4',40);
 tx text:='0x'||repeat('5',64); h text:=repeat('6',64);
 net text:='testnet'; bind text:=repeat('a',64); paid bigint; item jsonb; key text; card jsonb; one uuid; sweep uuid; post timestamptz;
BEGIN
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_claims_v2) THEN RAISE EXCEPTION 'EXPECTED_EMPTY_PREVIEW'; END IF;
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,992218,now()-interval '3 days',now()+interval '1 day');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES(net,992218,who,60,0,54,6,'[{"category":"onboarding","baseClaimWei":"9","xShareHeldWei":"1"},
   {"category":"active","baseClaimWei":"18","xShareHeldWei":"2"},{"category":"leader","baseClaimWei":"27","xShareHeldWei":"3"}]'),
  -- Too small for an extra part: no offer at all.
  (net,992218,other,5,0,5,0,'[{"category":"active","baseClaimWei":"5","xShareHeldWei":"0"}]');
 -- Only this wallet, this round and the friend types are counted. The leader part is not a friend.
 SET LOCAL session_replication_role=replica;
 INSERT INTO veinvite_multilevel_staging.entitlements(entitlement_key,network,policy_version,round_id,event_key,category,
  recipient_wallet,level_no,gross_wei)
 SELECT 'one_share_'||n,net,'multilevel-v1',round_id,'event'||n,category,wallet,level_no,10
 FROM (VALUES(1,992218,'onboarding',who,1),(2,992218,'onboarding',who,3),(3,992218,'active',who,1),(4,992218,'active',who,2),
  (5,992218,'active',who,5),(6,992218,'leader',who,0),(7,992217,'active',who,1),(8,992218,'active',other,1)) x(n,round_id,category,wallet,level_no);
 SET LOCAL session_replication_role=origin;
 IF public.multilevel_preview_list_wallet_v2(net,who)#>'{0,friends}'<>'{"onboarding":2,"direct":1,"active":3}'
 THEN RAISE EXCEPTION 'NO_COUNTS'; END IF;
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=now()-interval '30 minutes' WHERE wallet=who;
 item:=public.multilevel_preview_take_transfer_v2(net,'SEND'); key:=item->>'key';
 PERFORM public.multilevel_preview_commit_send_v2(net,key,(item->>'lease')::uuid,tx,'0x11',op,h,7);
 PERFORM public.multilevel_preview_release_transfer_v2(net,key,(item->>'lease')::uuid);
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=now()-interval '1 minute',lease=NULL;
 item:=public.multilevel_preview_take_transfer_v2(net,'CHECK');
 IF NOT public.multilevel_preview_payment_seen_v2(net,key,(item->>'lease')::uuid,tx,who,54,8)
  OR NOT public.multilevel_preview_payment_seen_v2(net,key,(item->>'lease')::uuid,tx,who,54,9) THEN RAISE EXCEPTION 'NOT_SEEN'; END IF;
 card:=public.multilevel_preview_list_wallet_v2(net,who)->0;
 IF jsonb_array_length(card->'offers')<>1 OR card#>>'{offers,0,category}'<>'round' OR card#>>'{offers,0,amount}'<>'6'
 THEN RAISE EXCEPTION 'NOT_ONE_OFFER %',card; END IF;
 one:=(card#>>'{offers,0,token}')::uuid; post:=clock_timestamp();
 IF public.multilevel_preview_share_check_v2(net,who,one,bind,'PUBLIC','401',post,NULL)<>'HOLDING' THEN RAISE EXCEPTION 'NOT_HELD'; END IF;
 -- Finality adds no second offer.
 paid:=floor(extract(epoch FROM now()-interval '1 minute'));
 IF public.multilevel_preview_confirm_transfer_v2(net,key,tx,op,who,'54',h,9,10,paid)<>'CONFIRMED' THEN RAISE EXCEPTION 'NOT_CONFIRMED'; END IF;
 IF (SELECT count(*) FROM veinvite_multilevel_staging.offers_v2)<>1 THEN RAISE EXCEPTION 'OFFER_ADDED'; END IF;
 UPDATE veinvite_multilevel_staging.offers_v2 SET opened=opened-interval '26 hours',posted=posted-interval '25 hours' WHERE token=one;
 SELECT posted INTO post FROM veinvite_multilevel_staging.offers_v2 WHERE token=one;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,observed) VALUES(one,'PUBLIC',bind,post+interval '13 hours');
 item:=public.multilevel_preview_due_x_v2(net); sweep:=(item->>'scan')::uuid;
 IF jsonb_array_length(item->'offers')<>1
  OR public.multilevel_preview_share_check_v2(net,who,one,bind,'PUBLIC','401',post,sweep)<>'VERIFIED'
  OR public.multilevel_preview_share_check_v2(net,who,one,bind,'PUBLIC','401',post,sweep)<>'VERIFIED' THEN RAISE EXCEPTION 'NOT_VERIFIED'; END IF;
 -- One transfer of the whole extra reward, sent and settled like any other.
 IF (SELECT array_agg(leg||amount) FROM veinvite_multilevel_staging.transfers_v2 WHERE leg<>'BASE')<>ARRAY['round6']
 THEN RAISE EXCEPTION 'NOT_ONE_TRANSFER'; END IF;
 -- A receipt has whole seconds and is never older than the transfer.
 PERFORM pg_sleep(1.1); paid:=floor(extract(epoch FROM clock_timestamp()));
 item:=public.multilevel_preview_take_transfer_v2(net,'SEND'); key:=item->>'key'; tx:='0x'||repeat('7',64);
 PERFORM public.multilevel_preview_commit_send_v2(net,key,(item->>'lease')::uuid,tx,'0x12',op,repeat('9',64),8);
 IF public.multilevel_preview_confirm_transfer_v2(net,key,tx,op,who,'6',repeat('9',64),11,12,paid)<>'CONFIRMED' THEN RAISE EXCEPTION 'NOT_SETTLED'; END IF;
 IF public.multilevel_preview_list_wallet_v2(net,who)#>'{0,shareResults}'<>'[{"category":"round","amount":"6","state":"PAID","reason":null}]'
  OR public.multilevel_preview_history_v2(net,who,NULL)#>>'{rows,0,received}'<>'60' THEN RAISE EXCEPTION 'NOT_PAID %',
   public.multilevel_preview_history_v2(net,who,NULL); END IF;
 -- No extra part, no offer.
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=now()-interval '20 minutes' WHERE wallet=other;
 PERFORM veinvite_multilevel_staging.confirm_wallet_v2(net,992218,other,'proof',now()-interval '1 minute');
 IF (SELECT count(*) FROM veinvite_multilevel_staging.offers_v2)<>1 THEN RAISE EXCEPTION 'EMPTY_OFFER'; END IF;
 -- A type of its own can no longer be offered or paid.
 BEGIN
  INSERT INTO veinvite_multilevel_staging.offers_v2(network,round_id,wallet,category,amount,opened) VALUES(net,992218,other,'active',1,now());
  RAISE EXCEPTION 'ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
END;
$one$;
ROLLBACK;
BEGIN;
DO $returned$
DECLARE who text:='0x'||repeat('3',40); net text:='testnet'; one uuid; bind text:=repeat('a',64); item jsonb;
BEGIN
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,992218,now()-interval '3 days',now()+interval '1 day');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown,requested)
 VALUES(net,992218,who,30,0,27,3,'[{"category":"onboarding","baseClaimWei":"9","xShareHeldWei":"1"},
   {"category":"active","baseClaimWei":"18","xShareHeldWei":"2"}]',now()-interval '28 hours');
 PERFORM veinvite_multilevel_staging.confirm_wallet_v2(net,992218,who,'proof',now()-interval '27 hours');
 SELECT token INTO one FROM veinvite_multilevel_staging.offers_v2;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,scan_id,observed)
 VALUES(one,'ABSENT',bind,gen_random_uuid(),now()-interval '2 hours');
 item:=public.multilevel_preview_due_x_v2(net);
 IF public.multilevel_preview_share_check_v2(net,who,one,bind,'ABSENT',NULL,NULL,(item->>'scan')::uuid)<>'RETURNED'
 THEN RAISE EXCEPTION 'NOT_RETURNED'; END IF;
 IF (SELECT array_agg(leg||amount) FROM veinvite_multilevel_staging.refunds_v2)<>ARRAY['round3']
  OR public.multilevel_preview_list_wallet_v2(net,who)#>>'{0,shareResults,0,reason}'<>'UNSHARED'
 THEN RAISE EXCEPTION 'NOT_RETURNED_ONCE'; END IF;
END;
$returned$;
ROLLBACK;
