-- The extra X reward opens when the coins arrive, not after finality over an hour later.
-- Only the opening moves. An extra reward is paid or returned after the base payment is final, as before.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
-- The 24 hours to post start here: when the offer was first shown, or when the coins were paid.
ALTER TABLE veinvite_multilevel_staging.offers_v2 ADD COLUMN opened timestamptz;
UPDATE veinvite_multilevel_staging.offers_v2 o SET opened=c.confirmed FROM veinvite_multilevel_staging.wallet_claims_v2 c
 WHERE (c.network,c.round_id,c.wallet)=(o.network,o.round_id,o.wallet);
ALTER TABLE veinvite_multilevel_staging.offers_v2 ALTER COLUMN opened SET NOT NULL;

CREATE FUNCTION pg_temp.swap(body text,old_text text,new_text text,times integer DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 -- Pasted text can carry Windows line ends.
 old_text:=replace(old_text,chr(13),''); new_text:=replace(new_text,chr(13),'');
 IF length(body)-length(replace(body,old_text,''))<>times*length(old_text)
 THEN RAISE EXCEPTION 'SHARE_ON_ARRIVAL_SOURCE_DRIFT %',left(old_text,60); END IF;
 RETURN replace(body,old_text,new_text);
END;
$$;
DO $edit$
DECLARE body text;
BEGIN
 -- First sight of the payment opens the offers. A dropped block keeps them: the same payment is sent again.
 body:=replace(pg_get_functiondef('public.multilevel_preview_payment_seen_v2(text,text,uuid,text,text,numeric,bigint)'::regprocedure),chr(13),'');
 EXECUTE pg_temp.swap(body,'  ON CONFLICT(id) DO UPDATE SET height=EXCLUDED.height; END IF;',
'  ON CONFLICT(id) DO UPDATE SET height=EXCLUDED.height;
  INSERT INTO veinvite_multilevel_staging.offers_v2(network,round_id,wallet,category,amount,opened)
  SELECT c.network,c.round_id,c.wallet,item->>''category'',(item->>''xShareHeldWei'')::numeric,
   date_trunc(''second'',clock_timestamp())
  FROM veinvite_multilevel_staging.transfers_v2 t
  JOIN veinvite_multilevel_staging.wallet_claims_v2 c USING(network,round_id,wallet)
  CROSS JOIN LATERAL jsonb_array_elements(c.breakdown) item
  WHERE t.id=p_key::uuid AND t.leg=''BASE'' AND (item->>''xShareHeldWei'')::numeric>0
  ON CONFLICT DO NOTHING; END IF;');

 body:=replace(pg_get_functiondef('veinvite_multilevel_staging.confirm_wallet_v2(text,bigint,text,text,timestamptz)'::regprocedure),chr(13),'');
 body:=pg_temp.swap(body,'offers_v2(network,round_id,wallet,category,amount)','offers_v2(network,round_id,wallet,category,amount,opened)');
 body:=pg_temp.swap(body,'(item->>''xShareHeldWei'')::numeric
','(item->>''xShareHeldWei'')::numeric,paid
');
 EXECUTE pg_temp.swap(body,'WHERE (item->>''xShareHeldWei'')::numeric>0;','WHERE (item->>''xShareHeldWei'')::numeric>0
 ON CONFLICT DO NOTHING;');

 body:=replace(pg_get_functiondef('public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)'::regprocedure),chr(13),'');
 body:=pg_temp.swap(body,'IF NOT FOUND OR o.confirmed IS NULL THEN','IF NOT FOUND THEN');
 body:=pg_temp.swap(body,'deadline:=o.confirmed+','deadline:=o.opened+');
 body:=pg_temp.swap(body,'p_created<o.confirmed','p_created<o.opened');
 EXECUTE pg_temp.swap(body,' INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,scan_id,observed)',
' -- A post can be found and held early. Nothing is paid or returned before the base payment is final.
 IF decision IN (''VERIFIED'',''RETURNED'') AND o.confirmed IS NULL THEN RETURN ''RETRY''; END IF;
 INSERT INTO veinvite_multilevel_staging.x_evidence_v2(token,kind,binding,scan_id,observed)');

 -- The same rule for every other way to settle an offer.
 body:=replace(pg_get_functiondef('veinvite_multilevel_staging.enqueue_v2()'::regprocedure),chr(13),'');
 EXECUTE pg_temp.swap(body,' ELSIF NEW.state=''VERIFIED'' AND OLD.state<>''VERIFIED'' THEN
',' ELSIF NEW.state IN (''VERIFIED'',''RETURNED'') AND OLD.state<>NEW.state AND NOT EXISTS(
   SELECT FROM veinvite_multilevel_staging.wallet_claims_v2 c WHERE c.confirmed IS NOT NULL
    AND (c.network,c.round_id,c.wallet)=(NEW.network,NEW.round_id,NEW.wallet)) THEN
  RAISE EXCEPTION ''BASE_PAYMENT_NOT_FINAL'';
 ELSIF NEW.state=''VERIFIED'' AND OLD.state<>''VERIFIED'' THEN
');

 body:=replace(pg_get_functiondef('public.multilevel_preview_due_x_v2(text)'::regprocedure),chr(13),'');
 body:=pg_temp.swap(body,'c.confirmed','a.opened',6);
 body:=pg_temp.swap(body,'b.confirmed','b.opened',2);
 EXECUTE pg_temp.swap(body,'priority,confirmed,token','priority,opened,token');

 body:=replace(pg_get_functiondef('public.multilevel_preview_list_wallet_v2(text,text)'::regprocedure),chr(13),'');
 EXECUTE pg_temp.swap(body,'c.confirmed+interval ''24 hours''','o.opened+interval ''24 hours''',2);

 body:=replace(pg_get_functiondef('public.multilevel_preview_health_v2(text)'::regprocedure),chr(13),'');
 EXECUTE pg_temp.swap(body,'c.confirmed<=t-interval ''24 hours''','o.opened<=t-interval ''24 hours''');
END $edit$;
DROP FUNCTION pg_temp.swap(text,text,text,integer);
COMMIT;
