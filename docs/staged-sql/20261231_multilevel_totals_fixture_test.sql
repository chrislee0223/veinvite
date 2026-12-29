-- Disposable database only. Synthetic wallets, always rolled back.
-- Only invited people are counted, blocked ones never are, and the active number never passes the total.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
CREATE FUNCTION pg_temp.w(x text) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||repeat(x,40) $$;
CREATE FUNCTION pg_temp.expect(label text,want jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got jsonb; BEGIN
 PERFORM refresh_facts_v2();
 got:=public.multilevel_preview_totals_v2('testnet-staging');
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: % instead of %',label,got,want; END IF; END $$;
DO $$ BEGIN
 -- No running round means no answer, not a zero.
 IF public.multilevel_preview_totals_v2('testnet-staging') IS NOT NULL THEN RAISE EXCEPTION 'NO_ROUND'; END IF;
END $$;
SELECT start_v2('testnet-staging',100,600,now()-interval '3 days');
INSERT INTO pool_windows_v2 VALUES('testnet-staging',100,now()-interval '1 day',now()+interval '6 days',0);
SELECT pg_temp.expect('EMPTY','{"joined":0,"active":0}');
-- a invited b and c, and was never invited.
INSERT INTO public.invitations(id,invite_code,activation_network,inviter_wallet,invitee_wallet,status,reward_status,sybil_status,
 activation_block,activated_at,vote_round_id) VALUES
 (9501,'KKK4444','testnet-staging',pg_temp.w('a'),pg_temp.w('b'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90),
 (9502,'LLL4444','testnet-staging',pg_temp.w('a'),pg_temp.w('c'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90);
SELECT pg_temp.expect('TWO_FRIENDS','{"joined":2,"active":0}');
-- b and the inviter a are active. Only b came through an invite, so the totals show one active person.
SELECT public.multilevel_preview_live_result_v2('testnet-staging',100,ARRAY[pg_temp.w('a'),pg_temp.w('b')],ARRAY[pg_temp.w('a'),pg_temp.w('b')]);
SELECT pg_temp.expect('ONE_ACTIVE','{"joined":2,"active":1}');
-- Still active while the next round has only just begun, and no longer after a whole round without activity.
UPDATE pool_windows_v2 SET opens=now()-interval '8 days',closes=now()-interval '1 day' WHERE round_id=100;
INSERT INTO pool_windows_v2 VALUES('testnet-staging',101,now()-interval '1 day',now()+interval '6 days',0);
SELECT pg_temp.expect('NEXT_ROUND','{"joined":2,"active":1}');
-- A blocked friend leaves both numbers.
INSERT INTO public.sybil_v2_wallet_restrictions(wallet_address,network,status) VALUES(pg_temp.w('b'),'testnet-staging','ACTIVE');
SELECT pg_temp.expect('BLOCKED','{"joined":1,"active":0}');
DELETE FROM public.sybil_v2_wallet_restrictions WHERE wallet_address=pg_temp.w('b');
SELECT pg_temp.expect('UNBLOCKED','{"joined":2,"active":1}');
UPDATE pool_windows_v2 SET opens=now()-interval '2 hours',closes=now()-interval '1 hour' WHERE round_id=101;
INSERT INTO pool_windows_v2 VALUES('testnet-staging',102,now()-interval '1 hour',now()+interval '6 days',0);
SELECT pg_temp.expect('TWO_ROUNDS_LATER','{"joined":2,"active":0}');
DO $$ BEGIN
 IF has_function_privilege('anon','public.multilevel_preview_totals_v2(text)','EXECUTE')
  OR has_function_privilege('authenticated','public.multilevel_preview_totals_v2(text)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.multilevel_preview_totals_v2(text)','EXECUTE')
 THEN RAISE EXCEPTION 'TOTALS_ACCESS'; END IF;
END $$;
ROLLBACK;
