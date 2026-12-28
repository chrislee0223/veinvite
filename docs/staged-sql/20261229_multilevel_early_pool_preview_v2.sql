-- The weekly transfer is visible within minutes, but it is final only after one to two hours.
-- This keeps the amount it will bring, so the app can show it as expected while the chain finishes.
-- Settlement, claims and payments still use the final amount only.
-- Adds one table of approvals and one column. Changes no recorded round, reward or payment.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
ALTER TABLE veinvite_multilevel_staging.pool_checks_v2 ADD COLUMN expected numeric(78,0) CHECK(expected>=0);

-- Money from before the five-level rewards may join one round, once, only with a row written by an operator.
-- `keep` stays unassigned in the reward pool. `at_most` is the approved maximum. `used` is what was added.
CREATE TABLE veinvite_multilevel_staging.saved_funds_v2(
 network text NOT NULL, round_id bigint NOT NULL CHECK(round_id>=2), PRIMARY KEY(network,round_id),
 keep numeric(78,0) NOT NULL CHECK(keep>=0), at_most numeric(78,0) NOT NULL CHECK(at_most>0),
 used numeric(78,0) CHECK(used BETWEEN 0 AND at_most), approved timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE veinvite_multilevel_staging.saved_funds_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.saved_funds_v2 FROM PUBLIC,anon,authenticated,service_role;

-- Everything both reward systems still owe. The live database replaces this with its own reader.
CREATE FUNCTION veinvite_multilevel_staging.owed_v2(net text)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT (SELECT coalesce(sum(fresh),0) FROM veinvite_multilevel_staging.funded_v2 WHERE network=net)
  -(SELECT coalesce(sum(t.amount),0) FROM veinvite_multilevel_staging.transfers_v2 t
    JOIN veinvite_multilevel_staging.receipts_v2 USING(id) WHERE t.network=net);
$$;

-- What the approved older money adds to a round: the balance less all obligations, the new allocation and `keep`.
CREATE FUNCTION veinvite_multilevel_staging.saved_part_v2(net text,r bigint,allocation numeric,balance numeric)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT least(s.at_most,
   greatest(0,balance-veinvite_multilevel_staging.owed_v2(net)-allocation-s.keep))
  FROM veinvite_multilevel_staging.saved_funds_v2 s WHERE s.network=net AND s.round_id=r AND s.used IS NULL),0);
$$;

-- The same three sources fund_v2 adds up. Returns of the previous round join once it is settled.
CREATE FUNCTION veinvite_multilevel_staging.expected_pool_v2(net text,r bigint,allocation numeric,balance numeric)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT allocation+veinvite_multilevel_staging.saved_part_v2(net,r,allocation,balance)
  +(SELECT coalesce(sum(f.amount),0) FROM veinvite_multilevel_staging.refunds_v2 f
    WHERE f.network=net AND f.round_id<r
     AND (f.leg='BASE' OR f.recorded<(SELECT opens FROM veinvite_multilevel_staging.pool_windows_v2
       WHERE network=net AND round_id=r))
     AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.credit_v2 h
       WHERE (h.network,h.round_id,h.wallet,h.leg)=(f.network,f.round_id,f.wallet,f.leg)))
  +(SELECT coalesce(sum(amount_wei),0) FROM veinvite_multilevel_staging.return_ledger
    WHERE network=net AND destination_round_id=r AND policy_version='multilevel-v1')
 -- The first round pays the missions from before the change, so it has no amount of its own.
 WHERE NOT EXISTS(SELECT FROM veinvite_multilevel_staging.launch_v2 WHERE network=net AND first_round=r);
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.owed_v2(text),
 veinvite_multilevel_staging.saved_part_v2(text,bigint,numeric,numeric),
 veinvite_multilevel_staging.expected_pool_v2(text,bigint,numeric,numeric)
 FROM PUBLIC,anon,authenticated,service_role;

-- The live copies of these functions carry a few approved edits, so change exact places instead of replacing them.
CREATE FUNCTION pg_temp.swap(body text,old_text text,new_text text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 -- Pasted text can carry Windows line ends.
 old_text:=replace(old_text,chr(13),''); new_text:=replace(new_text,chr(13),'');
 IF length(body)-length(replace(body,old_text,''))<>length(old_text)
 THEN RAISE EXCEPTION 'EARLY_POOL_SOURCE_DRIFT %',left(old_text,60); END IF;
 RETURN replace(body,old_text,new_text);
END;
$$;
DO $edit$
DECLARE body text;
BEGIN
 body:=replace(pg_get_functiondef('public.multilevel_preview_finish_pool_v2(text,bigint,uuid,text,timestamptz,text,text,text)'::regprocedure),chr(13),'');
 body:=pg_temp.swap(body,'notice text; severity integer:=0;','notice text; severity integer:=0; saved numeric; hoped numeric;');
 body:=pg_temp.swap(body,'     INSERT INTO veinvite_multilevel_staging.fresh_v2(network,round_id,amount,reference)
     VALUES(p_network,p_round,p_amount::numeric,p_network||'':''||p_reference);',
'     saved:=veinvite_multilevel_staging.saved_part_v2(p_network,p_round,p_amount::numeric,p_balance::numeric);
     INSERT INTO veinvite_multilevel_staging.fresh_v2(network,round_id,amount,reference)
     VALUES(p_network,p_round,p_amount::numeric+saved,p_network||'':''||p_reference);
     UPDATE veinvite_multilevel_staging.saved_funds_v2 SET used=saved
     WHERE network=p_network AND round_id=p_round AND used IS NULL;');
 body:=pg_temp.swap(body,' UPDATE veinvite_multilevel_staging.pool_checks_v2 SET phase=result,',
' -- A failed read keeps the last amount. A mismatch removes it.
 IF result IN (''CONFIRMING'',''SETTLING'') AND p_amount ~ ''^(0|[1-9][0-9]{0,77})$'' AND p_balance ~ ''^(0|[1-9][0-9]{0,77})$'' THEN
   hoped:=veinvite_multilevel_staging.expected_pool_v2(p_network,p_round,p_amount::numeric,p_balance::numeric);
 ELSIF result IN (''CONFIRMING'',''SETTLING'',''READ_FAILED'') THEN hoped:=q.expected; END IF;
 UPDATE veinvite_multilevel_staging.pool_checks_v2 SET expected=hoped,phase=result,');
 EXECUTE body;

 body:=replace(pg_get_functiondef('public.multilevel_preview_pool_v2(text)'::regprocedure),chr(13),'');
 EXECUTE pg_temp.swap(body,'''pool'',CASE WHEN s.status=''READY'' THEN pool::text END,',
'''pool'',CASE WHEN s.status=''READY'' THEN pool::text END,
   ''expected'',CASE WHEN s.status<>''READY'' THEN (SELECT q.expected::text FROM veinvite_multilevel_staging.pool_checks_v2 q
     WHERE q.network=p.network AND q.round_id=p.round_id) END,');

 body:=replace(pg_get_functiondef('public.multilevel_preview_stats_v2(text,text,boolean)'::regprocedure),chr(13),'');
 EXECUTE pg_temp.swap(body,'=''READY'' THEN pool END pool,closes FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=p_network',
'=''READY'' THEN pool ELSE (SELECT q.expected FROM veinvite_multilevel_staging.pool_checks_v2 q
     WHERE q.network=w.network AND q.round_id=w.round_id) END pool,closes FROM veinvite_multilevel_staging.pool_windows_v2 w WHERE network=p_network');
END $edit$;
DROP FUNCTION pg_temp.swap(text,text,text);
COMMIT;
