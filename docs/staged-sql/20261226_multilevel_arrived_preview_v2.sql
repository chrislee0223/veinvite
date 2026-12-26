-- The claim card may say that the coins have arrived before finality, which takes over an hour.
-- Display only. Payment, share offers and deadlines still wait for the final receipt.
-- If the chain drops the block, payment_seen_v2 loses its row and the card shows processing again.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $arrived$
DECLARE body text:=pg_get_functiondef('public.multilevel_preview_list_wallet_v2(text,text)'::regprocedure);
 marker CONSTANT text:='''offers'',coalesce(s.offers,''[]''::jsonb),';
BEGIN
 IF length(body)-length(replace(body,marker,''))<>length(marker) THEN RAISE EXCEPTION 'ARRIVED_SOURCE_DRIFT'; END IF;
 EXECUTE replace(body,marker,'''arrived'',c.confirmed IS NULL AND EXISTS(
   SELECT FROM veinvite_multilevel_staging.transfers_v2 t JOIN veinvite_multilevel_staging.payment_seen_v2 USING(id)
   WHERE t.network=p_network AND t.round_id=c.round_id AND t.wallet=p_wallet AND t.leg=''BASE''),
  '||marker);
END $arrived$;
COMMIT;
