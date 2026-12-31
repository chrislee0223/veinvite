-- Synthetic ledger and provider observations only. Always roll back.
BEGIN;
CREATE TABLE IF NOT EXISTS public.reward_x_promotion_post_submissions(x_post_id text,submission_state text);
DO $connectionless$
DECLARE net text:='testnet'; round_no bigint:=992240; a text:='0x'||repeat('3',40); b text:='0x'||repeat('4',40);
 c text:='0x'||repeat('5',40); d text:='0x'||repeat('6',40); e text:='0x'||repeat('7',40); f text:='0x'||repeat('8',40);
 ta uuid; tb uuid; tc uuid; td uuid; te uuid; tf uuid; bind text:=repeat('a',64); other text:=repeat('b',64);
 posted timestamptz:=clock_timestamp()-interval '13 hours'; check_time timestamptz; sweep uuid;
BEGIN
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,round_no,now()-interval '3 days',now()+interval '1 day');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown,requested)
 SELECT net,round_no,who,30,0,27,3,'[{"category":"active","baseClaimWei":"27","xShareHeldWei":"3"}]'::jsonb,now()-interval '14 hours'
 FROM unnest(ARRAY[a,b,c,d,e,f]) who;
 PERFORM veinvite_multilevel_staging.confirm_wallet_v2(net,round_no,who,'fixture-'||who,now()-interval '14 hours')
 FROM unnest(ARRAY[a,b,c,d,e,f]) who;
 SELECT token INTO ta FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=round_no AND wallet=a;
 SELECT token INTO tb FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=round_no AND wallet=b;
 SELECT token INTO tc FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=round_no AND wallet=c;
 SELECT token INTO td FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=round_no AND wallet=d;
 SELECT token INTO te FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=round_no AND wallet=e;
 SELECT token INTO tf FROM veinvite_multilevel_staging.offers_v2 WHERE network=net AND round_id=round_no AND wallet=f;
 IF public.multilevel_preview_connectionless_check_v1(net,a,ta,'SUBMIT',NULL,'901',NULL,NULL,NULL)<>'REGISTERED'
   OR public.multilevel_preview_connectionless_check_v1(net,a,ta,'PUBLIC',NULL,'902','91',posted,bind)<>'INVALID_POST'
   OR public.multilevel_preview_connectionless_check_v1(net,a,ta,'PUBLIC',NULL,'901','91',posted,bind)<>'HOLDING'
 THEN RAISE EXCEPTION 'EXPECTED_MANUAL_HOLD'; END IF;
 IF public.multilevel_preview_connectionless_check_v1(net,a,ta,'PUBLIC',NULL,'901','92',posted,other)<>'INVALID_POST'
   OR public.multilevel_preview_connectionless_check_v1(net,b,tb,'PUBLIC',NULL,'901','93',posted,other)<>'INVALID_POST'
   OR public.multilevel_preview_connectionless_check_v1(net,b,tb,'PUBLIC',NULL,'902','91',posted,other)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'EXPECTED_AUTHOR_AND_POST_EXCLUSIVITY'; END IF;
 IF EXISTS(SELECT FROM public.reward_x_promotion_x_identities WHERE recipient_wallet=a)
   OR EXISTS(SELECT FROM public.reward_x_promotion_oauth_proofs WHERE recipient_wallet=a)
 THEN RAISE EXCEPTION 'INFERRED_AUTHOR_IS_NOT_OAUTH'; END IF;
 -- A later explicit connection to a different account does not change an active hold.
 INSERT INTO public.reward_x_promotion_x_identities(network,recipient_wallet,x_author_id,policy_version,first_verified_at)
 VALUES(net,a,'95','multilevel-v1',now());
 INSERT INTO public.reward_x_promotion_oauth_proofs(network,recipient_wallet,x_author_id) VALUES(net,a,'95');
 BEGIN
  INSERT INTO public.reward_x_promotion_x_identities(network,recipient_wallet,x_author_id,policy_version,first_verified_at)
  VALUES(net,b,'91','multilevel-v1',now());
  RAISE EXCEPTION 'ANOTHER_WALLET_CONNECTED';
 EXCEPTION WHEN unique_violation THEN IF SQLERRM<>'X_ACCOUNT_ALREADY_USED' THEN RAISE; END IF; END;
 IF public.multilevel_preview_connectionless_check_v1(net,a,ta,'PUBLIC',NULL,'901','95',posted,other)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'HOLD_AUTHOR_CHANGED'; END IF;
 INSERT INTO public.reward_x_promotion_x_identities(network,recipient_wallet,x_author_id,policy_version,first_verified_at)
 VALUES(net,b,'96','multilevel-v1',now());
 INSERT INTO public.reward_x_promotion_oauth_proofs(network,recipient_wallet,x_author_id) VALUES(net,b,'96');
 IF public.multilevel_preview_connectionless_check_v1(net,b,tb,'PUBLIC',NULL,'902','97',posted,other)<>'INVALID_POST'
   OR public.multilevel_preview_share_check_v2(net,b,tb,other,'PUBLIC','902',posted,NULL)<>'HOLDING'
 THEN RAISE EXCEPTION 'CONNECTED_AUTHOR_PRECEDENCE'; END IF;

 -- The old tables and observer still prevent reuse and late posting.
 INSERT INTO public.reward_x_promotion_post_submissions(x_post_id,submission_state) VALUES('903','SUBMITTED');
 IF public.multilevel_preview_connectionless_check_v1(net,c,tc,'PUBLIC',NULL,'903','97',posted,bind)<>'INVALID_POST'
   OR public.multilevel_preview_connectionless_check_v1(net,c,tc,'PUBLIC',NULL,'904','96',posted,bind)<>'INVALID_POST'
   OR public.multilevel_preview_connectionless_check_v1(net,c,tc,'PUBLIC',NULL,'905','98',posted-interval '3 days',bind)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'LEGACY_OR_LATE_POST_ACCEPTED'; END IF;
 -- A candidate which could not be read never becomes negative evidence.
 PERFORM public.multilevel_preview_connectionless_check_v1(net,c,tc,'CANDIDATE',NULL,'910',NULL,NULL,NULL);
 UPDATE veinvite_multilevel_staging.offers_v2 SET opened=now()-interval '28 hours',checked=clock_timestamp(),
  searched=clock_timestamp(),scan_id=gen_random_uuid() WHERE token=tc;
 SELECT scan_id INTO sweep FROM veinvite_multilevel_staging.offers_v2 WHERE token=tc;
 IF public.multilevel_preview_connectionless_check_v1(net,c,tc,'EMPTY_PASTE',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
 THEN RAISE EXCEPTION 'CANDIDATE_RETURNED'; END IF;

 -- Read table state in a separate statement from the volatile RPC so it sees that RPC's writes.
 -- An individually resolved candidate no longer blocks a later complete search.
 PERFORM public.multilevel_preview_connectionless_check_v1(net,d,td,'CANDIDATE',NULL,'911',NULL,NULL,NULL);
 IF public.multilevel_preview_connectionless_check_v1(net,d,td,'REJECT',NULL,'911',NULL,NULL,NULL)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'REJECTED_CANDIDATE_WRONG_STATUS'; END IF;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.connectionless_x_offers_v1 WHERE token=td AND candidate IS NOT NULL)
 THEN RAISE EXCEPTION 'REJECTED_CANDIDATE_NOT_CLEARED'; END IF;
 -- Return only after the full grace period and two independent completed, spaced searches.
 UPDATE veinvite_multilevel_staging.offers_v2 SET opened=now()-interval '28 hours',checked=clock_timestamp(),
  searched=NULL,scan_id=gen_random_uuid() WHERE token=td;
 SELECT scan_id INTO sweep FROM veinvite_multilevel_staging.offers_v2 WHERE token=td;
 IF public.multilevel_preview_connectionless_check_v1(net,d,td,'EMPTY_SEARCH',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
 THEN RAISE EXCEPTION 'UNCONFIRMED_SEARCH'; END IF;
 UPDATE veinvite_multilevel_staging.offers_v2 SET searched=checked WHERE token=td;
 IF public.multilevel_preview_connectionless_check_v1(net,d,td,'EMPTY_SEARCH',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
   OR public.multilevel_preview_connectionless_check_v1(net,d,td,'EMPTY_SEARCH',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
 THEN RAISE EXCEPTION 'SAME_SEARCH_RETURNED'; END IF;
 -- Age the synthetic first observation to exercise the independent second sweep.
 UPDATE veinvite_multilevel_staging.connectionless_x_empty_v1 SET observed=now()-interval '2 hours' WHERE token=td;
 check_time:=clock_timestamp(); sweep:=gen_random_uuid();
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=check_time,searched=check_time,scan_id=sweep WHERE token=td;
 IF public.multilevel_preview_connectionless_check_v1(net,d,td,'EMPTY_SEARCH',sweep,NULL,NULL,NULL,NULL)<>'RETURNED'
   OR public.multilevel_preview_connectionless_check_v1(net,d,td,'EMPTY_SEARCH',sweep,NULL,NULL,NULL,NULL)<>'RETURNED'
 THEN RAISE EXCEPTION 'SEARCH_NOT_RETURNED_ONCE'; END IF;

 -- A confirmed invalid submission clears only that address; a retry does not.
 IF public.multilevel_preview_connectionless_check_v1(net,e,te,'SUBMIT',NULL,'905',NULL,NULL,NULL)<>'REGISTERED'
   OR public.multilevel_preview_connectionless_check_v1(net,e,te,'CANDIDATE',NULL,'905',NULL,NULL,NULL)<>'RETRY'
   OR public.multilevel_preview_connectionless_check_v1(net,e,te,'REJECT',NULL,'999',NULL,NULL,NULL)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'ADDRESS_RETRY_OR_STALE_STATUS'; END IF;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.connectionless_x_offers_v1 WHERE token=te AND submitted='905' AND NOT rejected)
 THEN RAISE EXCEPTION 'ADDRESS_NOT_PRESERVED_ON_RETRY_OR_STALE_CHECK'; END IF;
 IF public.multilevel_preview_connectionless_check_v1(net,e,te,'REJECT',NULL,'905',NULL,NULL,NULL)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'INVALID_ADDRESS_WRONG_STATUS'; END IF;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.connectionless_x_offers_v1 WHERE token=te AND submitted IS NULL AND rejected AND candidate IS NULL)
 THEN RAISE EXCEPTION 'INVALID_ADDRESS_NOT_CLEARED'; END IF;
 IF public.multilevel_preview_connectionless_check_v1(net,e,te,'SUBMIT_SEARCH',NULL,'906',NULL,NULL,NULL)<>'REGISTERED'
   OR public.multilevel_preview_connectionless_check_v1(net,e,te,'REJECT',NULL,'905',NULL,NULL,NULL)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'CORRECTION_OR_STALE_REJECT_STATUS'; END IF;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.connectionless_x_offers_v1 WHERE token=te AND submitted='906' AND NOT rejected AND share_mode='search')
 THEN RAISE EXCEPTION 'CORRECTION_OR_STALE_REJECT_FAILED'; END IF;
 check_time:=clock_timestamp(); sweep:=gen_random_uuid();
 UPDATE veinvite_multilevel_staging.offers_v2 SET opened=now()-interval '28 hours',checked=check_time,searched=check_time,scan_id=sweep WHERE token=te;
 IF public.multilevel_preview_connectionless_check_v1(net,e,te,'SUBMIT_SEARCH',NULL,'907',NULL,NULL,NULL)<>'WINDOW_CLOSED'
   OR public.multilevel_preview_connectionless_check_v1(net,e,te,'SUBMIT',NULL,'906',NULL,NULL,NULL)<>'WINDOW_CLOSED'
   OR public.multilevel_preview_connectionless_check_v1(net,e,te,'EMPTY_PASTE',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
   OR public.multilevel_preview_connectionless_check_v1(net,e,te,'EMPTY_SEARCH',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
 THEN RAISE EXCEPTION 'SUBMITTED_ADDRESS_RETURNED_OR_WINDOW_EXTENDED'; END IF;
 IF public.multilevel_preview_connectionless_check_v1(net,e,te,'REJECT',sweep,'906',NULL,NULL,NULL)<>'INVALID_POST'
   OR public.multilevel_preview_connectionless_check_v1(net,e,te,'SUBMIT',NULL,'908',NULL,NULL,NULL)<>'WINDOW_CLOSED'
   OR public.multilevel_preview_connectionless_check_v1(net,e,te,'EMPTY_SEARCH',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
 THEN RAISE EXCEPTION 'REJECTED_ADDRESS_FIRST_CHECK_FAILED'; END IF;
 UPDATE veinvite_multilevel_staging.connectionless_x_empty_v1 SET observed=now()-interval '2 hours' WHERE token=te;
 check_time:=clock_timestamp(); sweep:=gen_random_uuid();
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=check_time,searched=check_time,scan_id=sweep WHERE token=te;
 IF public.multilevel_preview_connectionless_check_v1(net,e,te,'EMPTY_SEARCH',sweep,NULL,NULL,NULL,NULL)<>'RETURNED'
 THEN RAISE EXCEPTION 'REJECTED_ADDRESS_NOT_RETURNED_AFTER_TWO_CHECKS'; END IF;

 -- Paste expiry after an invalid address: prior to grace, no return; after two independent checks, one return.
 IF public.multilevel_preview_connectionless_check_v1(net,f,tf,'SUBMIT',NULL,'911',NULL,NULL,NULL)<>'REGISTERED'
   OR public.multilevel_preview_connectionless_check_v1(net,f,tf,'REJECT',NULL,'911',NULL,NULL,NULL)<>'INVALID_POST'
 THEN RAISE EXCEPTION 'PASTE_INVALID_ADDRESS_WRONG_STATUS'; END IF;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.connectionless_x_offers_v1 WHERE token=tf AND submitted IS NULL AND rejected AND share_mode='paste')
 THEN RAISE EXCEPTION 'PASTE_INVALID_ADDRESS_NOT_CLEARED'; END IF;
 check_time:=clock_timestamp(); sweep:=gen_random_uuid();
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=check_time,scan_id=sweep WHERE token=tf;
 IF public.multilevel_preview_connectionless_check_v1(net,f,tf,'EMPTY_PASTE',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
 THEN RAISE EXCEPTION 'PASTE_BEFORE_DEADLINE'; END IF;
 UPDATE veinvite_multilevel_staging.offers_v2 SET opened=now()-interval '28 hours' WHERE token=tf;
 IF public.multilevel_preview_connectionless_check_v1(net,f,tf,'EMPTY_PASTE',sweep,NULL,NULL,NULL,NULL)<>'RETRY'
 THEN RAISE EXCEPTION 'PASTE_FIRST_CHECK'; END IF;
 UPDATE veinvite_multilevel_staging.connectionless_x_empty_v1 SET observed=now()-interval '2 hours' WHERE token=tf;
 check_time:=clock_timestamp(); sweep:=gen_random_uuid();
 UPDATE veinvite_multilevel_staging.offers_v2 SET checked=check_time,scan_id=sweep WHERE token=tf;
 IF public.multilevel_preview_connectionless_check_v1(net,f,tf,'EMPTY_PASTE',sweep,NULL,NULL,NULL,NULL)<>'RETURNED'
 THEN RAISE EXCEPTION 'PASTE_NOT_RETURNED'; END IF;

 -- Advance the synthetic held post through the existing finality and hold observer.
 UPDATE veinvite_multilevel_staging.offers_v2 SET opened=now()-interval '28 hours',posted=now()-interval '26 hours' WHERE token=ta;
 SELECT o.posted INTO posted FROM veinvite_multilevel_staging.offers_v2 o WHERE token=ta;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,observed) VALUES(ta,'PUBLIC',bind,posted+interval '13 hours');
 IF public.multilevel_preview_connectionless_check_v1(net,a,ta,'PUBLIC',NULL,'901','91',posted,bind)<>'VERIFIED'
   OR public.multilevel_preview_connectionless_check_v1(net,a,ta,'PUBLIC',NULL,'901','91',posted,bind)<>'VERIFIED'
 THEN RAISE EXCEPTION 'NOT_VERIFIED'; END IF;
 IF (SELECT count(*) FROM veinvite_multilevel_staging.transfers_v2 WHERE network=net AND round_id=round_no AND wallet=a AND leg='round')<>1
   OR (SELECT count(*) FROM veinvite_multilevel_staging.refunds_v2 WHERE network=net AND round_id=round_no AND wallet=d AND leg='round')<>1
 THEN RAISE EXCEPTION 'NOT_EXACTLY_ONCE'; END IF;
 IF has_function_privilege('anon','public.multilevel_preview_connectionless_check_v1(text,text,uuid,text,uuid,text,text,timestamptz,text)','EXECUTE')
   OR has_function_privilege('authenticated','public.multilevel_preview_connectionless_state_v1(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'CLIENT_PRIVILEGE'; END IF;
END;
$connectionless$;
ROLLBACK;
