-- Synthetic ledger only. Always roll back.
BEGIN;
DO $exercise$
DECLARE
 c record; who text; tx text; op text:='0x'||repeat('4',40); h text:=repeat('6',64);
 item jsonb; seen text[]:='{}'; expected text[]:='{}'; tokens uuid[]; sweep uuid; n integer:=0;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR
    EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_claims_v2)
 THEN RAISE EXCEPTION 'EXPECTED_EMPTY_PREVIEW'; END IF;
 IF has_function_privilege('authenticated','public.multilevel_preview_share_searched_v2(text,uuid,uuid[])','EXECUTE')
  OR has_function_privilege('anon','public.multilevel_preview_share_searched_v2(text,uuid,uuid[])','EXECUTE')
  OR NOT has_function_privilege('service_role','public.multilevel_preview_share_searched_v2(text,uuid,uuid[])','EXECUTE')
 THEN RAISE EXCEPTION 'BAD_GRANTS'; END IF;
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES
  ('testnet',992217,now()-interval '9 days',now()-interval '1 minute');
 -- Hours since payment, since the last attempt, since the last completed search, since posting.
 FOR c IN SELECT * FROM (VALUES
  (0.5,NULL,NULL,NULL,false), (1.5,NULL,NULL,NULL,true),
  (3,1.5,NULL,NULL,false),    (5,3,NULL,NULL,true),      -- the search was unavailable
  (10,8,8,NULL,false),        (13,11,11,NULL,true),
  (20,7,7,NULL,false),        (26,12,12,NULL,true),
  (30,1,1,NULL,false),        (30,3,3,NULL,true),        -- second proof of absence
  (80,5,5,NULL,false),        (80,25,25,NULL,true),
  (110,5,NULL,109,false),     (110,25,NULL,109,true),    -- found, but never resolved
  (30,3,NULL,29,true)
 ) v(paid,tried,done,posted,due) LOOP
  n:=n+1; who:='0x'||lpad(to_hex(n),40,'0'); tx:='0x'||lpad(to_hex(n),64,'0');
  INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
  VALUES('testnet',992217,who,10,0,9,1,'[{"category":"onboarding","baseClaimWei":"9","xShareHeldWei":"1"}]');
  UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=now()-(c.paid+0.01)*interval '1 hour'
  WHERE network='testnet' AND round_id=992217 AND wallet=who;
  item:=public.multilevel_preview_next_transfer_v2('testnet');
  PERFORM public.multilevel_preview_journal_transfer_v2('testnet',item->>'key',tx,'0x11',op,h,7);
  PERFORM public.multilevel_preview_confirm_transfer_v2('testnet',item->>'key',tx,op,who,'9',h,8,9,
   floor(extract(epoch FROM now()-c.paid*interval '1 hour'))::bigint);
  UPDATE veinvite_multilevel_staging.offers_v2 SET checked=now()-c.tried*interval '1 hour',
   searched=now()-c.done*interval '1 hour',posted=now()-c.posted*interval '1 hour',
   post_id=CASE WHEN c.posted IS NOT NULL THEN (900+n)::text END,
   state=CASE WHEN c.posted IS NOT NULL THEN 'HOLDING' ELSE 'OFFERED' END
  WHERE network='testnet' AND wallet=who;
  IF c.due THEN expected:=expected||who; END IF;
 END LOOP;
 LOOP
  item:=public.multilevel_preview_due_x_v2('testnet');
  EXIT WHEN item IS NULL;
  seen:=seen||(item->>'wallet');
  IF cardinality(seen)>n THEN RAISE EXCEPTION 'REPEATED_SEARCH'; END IF;
 END LOOP;
 IF ARRAY(SELECT unnest(seen) ORDER BY 1) IS DISTINCT FROM ARRAY(SELECT unnest(expected) ORDER BY 1)
 THEN RAISE EXCEPTION 'BAD_SCHEDULE seen % expected %',seen,expected; END IF;
 -- Only the current scan can record a search, and recording it changes neither state nor evidence.
 who:='0x'||lpad(to_hex(2),40,'0');
 SELECT array_agg(token),max(scan_id::text)::uuid INTO tokens,sweep
 FROM veinvite_multilevel_staging.offers_v2 WHERE wallet=who;
 IF public.multilevel_preview_share_searched_v2('testnet',gen_random_uuid(),tokens)<>0
  OR public.multilevel_preview_share_searched_v2('testnet',sweep,tokens)<>1
 THEN RAISE EXCEPTION 'BAD_SCAN'; END IF;
 -- A separate statement sees the update above.
 IF (SELECT searched IS DISTINCT FROM checked OR state<>'OFFERED'
      FROM veinvite_multilevel_staging.offers_v2 WHERE wallet=who)
  OR EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2)
  OR EXISTS(SELECT FROM veinvite_multilevel_staging.refunds_v2)
 THEN RAISE EXCEPTION 'BAD_SEARCH_RECORD'; END IF;
END;
$exercise$;
ROLLBACK;
