-- One post on X for the whole round, and the extra reward in one transfer instead of one per reward type.
-- The amount is the sum of the parts that were held before. Deadlines, checks and returns stay as they are.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
LOCK TABLE veinvite_multilevel_staging.offers_v2,veinvite_multilevel_staging.transfers_v2 IN SHARE ROW EXCLUSIVE MODE;
DO $empty$ BEGIN
 -- An open offer per type would let the round be shared twice.
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.offers_v2) THEN RAISE EXCEPTION 'ONE_SHARE_OFFERS_EXIST'; END IF;
END $empty$;
ALTER TABLE veinvite_multilevel_staging.offers_v2 DROP CONSTRAINT offers_v2_category_check,
 ADD CONSTRAINT offers_v2_category_check CHECK (category='round');
ALTER TABLE veinvite_multilevel_staging.transfers_v2 DROP CONSTRAINT transfers_v2_leg_check,
 ADD CONSTRAINT transfers_v2_leg_check CHECK (leg IN ('BASE','round'));

CREATE FUNCTION pg_temp.swap(body text,old_text text,new_text text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 -- Pasted text can carry Windows line ends.
 old_text:=replace(old_text,chr(13),''); new_text:=replace(new_text,chr(13),'');
 IF length(body)-length(replace(body,old_text,''))<>length(old_text)
 THEN RAISE EXCEPTION 'ONE_SHARE_SOURCE_DRIFT %',left(old_text,60); END IF;
 RETURN replace(body,old_text,new_text);
END;
$$;
DO $edit$
DECLARE body text;
BEGIN
 body:=replace(pg_get_functiondef('public.multilevel_preview_payment_seen_v2(text,text,uuid,text,text,numeric,bigint)'::regprocedure),chr(13),'');
 body:=pg_temp.swap(body,'c.wallet,item->>''category'',(item->>''xShareHeldWei'')::numeric,',
  'c.wallet,''round'',sum((item->>''xShareHeldWei'')::numeric),');
 EXECUTE pg_temp.swap(body,'AND (item->>''xShareHeldWei'')::numeric>0
',' AND (item->>''xShareHeldWei'')::numeric>0
  GROUP BY c.network,c.round_id,c.wallet
');

 body:=replace(pg_get_functiondef('veinvite_multilevel_staging.confirm_wallet_v2(text,bigint,text,text,timestamptz)'::regprocedure),chr(13),'');
 body:=pg_temp.swap(body,'SELECT net,r,who,item->>''category'',(item->>''xShareHeldWei'')::numeric,paid',
  'SELECT net,r,who,''round'',sum((item->>''xShareHeldWei'')::numeric),paid');
 EXECUTE pg_temp.swap(body,'WHERE (item->>''xShareHeldWei'')::numeric>0
','WHERE (item->>''xShareHeldWei'')::numeric>0 HAVING count(*)>0
');

 -- Settled numbers for the prepared post: friends who are new, and friends who were active, in this round.
 body:=replace(pg_get_functiondef('public.multilevel_preview_list_wallet_v2(text,text)'::regprocedure),chr(13),'');
 EXECUTE pg_temp.swap(body,'''breakdown'',c.breakdown,','''breakdown'',c.breakdown,
  ''friends'',(SELECT jsonb_build_object(''onboarding'',count(*) FILTER (WHERE e.category=''onboarding''),
    ''direct'',count(*) FILTER (WHERE e.category=''onboarding'' AND e.level_no=1),
    ''active'',count(*) FILTER (WHERE e.category=''active''))
   FROM veinvite_multilevel_staging.entitlements e WHERE e.network=p_network AND e.round_id=c.round_id
    AND e.recipient_wallet=p_wallet AND e.policy_version=''multilevel-v1''),');

 -- Exists in the live database only.
 IF to_regprocedure('public.sybil_reward_received(text)') IS NOT NULL THEN
  body:=replace(pg_get_functiondef('public.sybil_reward_received(text)'::regprocedure),chr(13),'');
  EXECUTE pg_temp.swap(body,'t.leg = e.category','t.leg = ''round''');
 END IF;
END $edit$;
DROP FUNCTION pg_temp.swap(text,text,text);
COMMIT;
