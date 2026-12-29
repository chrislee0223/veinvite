-- Synthetic ledger only. Always roll back.
BEGIN;
DO $arrival$
DECLARE
 who text:='0x'||repeat('3',40); op text:='0x'||repeat('4',40); tx text:='0x'||repeat('5',64); h text:=repeat('6',64);
 net text:='testnet'; bind text:=repeat('a',64); paid bigint; item jsonb; key text; card jsonb; again jsonb;
 one uuid; two uuid; three uuid; sweep uuid; post timestamptz;
BEGIN
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_claims_v2) THEN RAISE EXCEPTION 'EXPECTED_EMPTY_PREVIEW'; END IF;
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,992217,now()-interval '3 days',now()+interval '1 day');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 VALUES(net,992217,who,60,0,54,6,'[{"category":"onboarding","baseClaimWei":"9","xShareHeldWei":"1"},
   {"category":"active","baseClaimWei":"18","xShareHeldWei":"2"},{"category":"leader","baseClaimWei":"27","xShareHeldWei":"3"}]');
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=now()-interval '30 minutes' WHERE wallet=who;
 item:=public.multilevel_preview_take_transfer_v2(net,'SEND'); key:=item->>'key';
 PERFORM public.multilevel_preview_commit_send_v2(net,key,(item->>'lease')::uuid,tx,'0x11',op,h,7);
 PERFORM public.multilevel_preview_release_transfer_v2(net,key,(item->>'lease')::uuid);
 IF public.multilevel_preview_list_wallet_v2(net,who)#>'{0,offers}'<>'[]' THEN RAISE EXCEPTION 'OPENED_BEFORE_ARRIVAL'; END IF;
 UPDATE veinvite_multilevel_staging.transfer_work_v2 SET due=now()-interval '1 minute',lease=NULL;
 item:=public.multilevel_preview_take_transfer_v2(net,'CHECK');
 IF NOT public.multilevel_preview_payment_seen_v2(net,key,(item->>'lease')::uuid,tx,who,54,8) THEN RAISE EXCEPTION 'NOT_SEEN'; END IF;
 card:=public.multilevel_preview_list_wallet_v2(net,who)->0;
 IF card->>'state'<>'RESERVED' OR card->>'arrived'<>'true' OR jsonb_array_length(card->'offers')<>3
  OR (card#>>'{offers,0,deadline}')::timestamptz NOT BETWEEN now()+interval '23 hours 59 minutes' AND clock_timestamp()+interval '24 hours'
 THEN RAISE EXCEPTION 'NOT_OPENED_ON_ARRIVAL %',card; END IF;
 -- A repeated or withdrawn sighting changes neither the links nor the deadline.
 PERFORM public.multilevel_preview_payment_seen_v2(net,key,(item->>'lease')::uuid,tx,who,54,NULL);
 PERFORM public.multilevel_preview_payment_seen_v2(net,key,(item->>'lease')::uuid,tx,who,54,9);
 again:=public.multilevel_preview_list_wallet_v2(net,who)->0;
 IF again->'offers'<>card->'offers' THEN RAISE EXCEPTION 'OFFERS_CHANGED'; END IF;
 one:=(card#>>'{offers,0,token}')::uuid; two:=(card#>>'{offers,1,token}')::uuid; three:=(card#>>'{offers,2,token}')::uuid;
 -- A post is accepted and held before finality. An older one is not.
 post:=clock_timestamp();
 IF public.multilevel_preview_share_check_v2(net,who,one,bind,'PUBLIC','300',post-interval '1 minute',NULL)<>'INVALID_POST'
  OR public.multilevel_preview_share_check_v2(net,who,one,bind,'PUBLIC','301',post,NULL)<>'HOLDING'
 THEN RAISE EXCEPTION 'NOT_HELD'; END IF;
 -- Not final after more than a day: held, neither paid nor returned.
 UPDATE veinvite_multilevel_staging.offers_v2 SET opened=opened-interval '26 hours',
  posted=posted-interval '25 hours' WHERE wallet=who;
 SELECT posted INTO post FROM veinvite_multilevel_staging.offers_v2 WHERE token=one;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,observed) VALUES
  (one,'PUBLIC',bind,post+interval '13 hours'),(two,'ABSENT',bind,now()-interval '3 hours');
 sweep:=(public.multilevel_preview_due_x_v2(net)->>'scan')::uuid;
 IF sweep IS NULL OR public.multilevel_preview_share_check_v2(net,who,one,bind,'PUBLIC','301',post,sweep)<>'RETRY'
  OR public.multilevel_preview_share_check_v2(net,who,two,bind,'ABSENT',NULL,NULL,sweep)<>'RETRY'
  OR EXISTS(SELECT FROM veinvite_multilevel_staging.refunds_v2)
  OR EXISTS(SELECT FROM veinvite_multilevel_staging.transfers_v2 WHERE leg<>'BASE') THEN RAISE EXCEPTION 'SETTLED_BEFORE_FINALITY'; END IF;
 BEGIN
  UPDATE veinvite_multilevel_staging.offers_v2 SET state='RETURNED' WHERE token=three;
  RAISE EXCEPTION 'ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'BASE_PAYMENT_NOT_FINAL' THEN RAISE; END IF; END;
 -- Finality keeps the same offers, then the extra reward is paid once.
 paid:=floor(extract(epoch FROM now()-interval '1 minute'));
 IF public.multilevel_preview_confirm_transfer_v2(net,key,tx,op,who,'54',h,9,10,paid)<>'CONFIRMED' THEN RAISE EXCEPTION 'NOT_CONFIRMED'; END IF;
 IF (SELECT count(*) FROM veinvite_multilevel_staging.offers_v2 WHERE token IN (one,two,three))<>3
  OR (SELECT count(*) FROM veinvite_multilevel_staging.offers_v2)<>3 THEN RAISE EXCEPTION 'OFFERS_REPLACED'; END IF;
 IF public.multilevel_preview_share_check_v2(net,who,one,bind,'PUBLIC','301',post,sweep)<>'VERIFIED'
  OR public.multilevel_preview_share_check_v2(net,who,one,bind,'PUBLIC','301',post,sweep)<>'VERIFIED' THEN RAISE EXCEPTION 'NOT_VERIFIED'; END IF;
 IF (SELECT count(*) FROM veinvite_multilevel_staging.transfers_v2 WHERE leg='onboarding' AND amount=1)<>1
 THEN RAISE EXCEPTION 'NOT_PAID_ONCE'; END IF;
END;
$arrival$;
ROLLBACK;
