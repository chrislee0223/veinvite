-- Disposable database only. Synthetic wallets, always rolled back.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
CREATE FUNCTION pg_temp.w(x text) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||repeat(x,40) $$;
CREATE FUNCTION pg_temp.expect(label text,who text,want jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got jsonb; BEGIN
 PERFORM refresh_facts_v2();
 got:=public.multilevel_preview_friends_v2('testnet-staging',upper(pg_temp.w(who)))->'friends';
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: % instead of %',label,got,want; END IF; END $$;
CREATE FUNCTION pg_temp.f(who text,live boolean,below int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object(pg_temp.w(who),jsonb_build_object('live',live,'friendsLive',below)) $$;
DO $$ BEGIN
 -- No running round means no answer.
 IF public.multilevel_preview_friends_v2('testnet-staging',pg_temp.w('a')) IS NOT NULL THEN RAISE EXCEPTION 'NO_ROUND'; END IF;
END $$;
SELECT start_v2('testnet-staging',100,600,now()-interval '3 days');
INSERT INTO pool_windows_v2 VALUES('testnet-staging',100,now()-interval '1 day',now()+interval '6 days',0);
SELECT pg_temp.expect('NOBODY','a','{}');
-- a invited b and c, and b invited d, all long ago.
INSERT INTO public.invitations(id,invite_code,activation_network,inviter_wallet,invitee_wallet,status,reward_status,sybil_status,
 activation_block,activated_at,vote_round_id) VALUES
 (9601,'MMM4444','testnet-staging',pg_temp.w('a'),pg_temp.w('b'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90),
 (9602,'NNN4444','testnet-staging',pg_temp.w('a'),pg_temp.w('c'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90),
 (9603,'PPP4444','testnet-staging',pg_temp.w('b'),pg_temp.w('d'),'COMPLETED','PAID','CLEAR',100,now()-interval '80 days',91);
SELECT pg_temp.expect('NONE_ACTIVE','a',pg_temp.f('b',false,0)||pg_temp.f('c',false,0));
-- c and d are active: c is gold, and b carries one gold dot without being active.
SELECT public.multilevel_preview_live_result_v2('testnet-staging',100,ARRAY[pg_temp.w('c'),pg_temp.w('d')],ARRAY[pg_temp.w('c'),pg_temp.w('d')]);
SELECT pg_temp.expect('ACTIVE','a',pg_temp.f('b',false,1)||pg_temp.f('c',true,0));
SELECT pg_temp.expect('ONE_BELOW','b',pg_temp.f('d',true,0));
-- A blocked friend is never shown as active.
INSERT INTO public.sybil_v2_wallet_restrictions(wallet_address,network,status) VALUES(pg_temp.w('d'),'testnet-staging','ACTIVE');
SELECT pg_temp.expect('BLOCKED','a',pg_temp.f('b',false,0)||pg_temp.f('c',true,0));
DELETE FROM public.sybil_v2_wallet_restrictions WHERE wallet_address=pg_temp.w('d');
-- The next round starts empty for everybody.
UPDATE pool_windows_v2 SET opens=now()-interval '8 days',closes=now()-interval '1 day' WHERE round_id=100;
INSERT INTO pool_windows_v2 VALUES('testnet-staging',101,now()-interval '1 day',now()+interval '6 days',0);
SELECT pg_temp.expect('NEXT_ROUND','a',pg_temp.f('b',false,0)||pg_temp.f('c',false,0));
-- A friend whose first round is the running one is live from the start.
UPDATE public.invitations SET vote_round_id=101 WHERE id=9602;
SELECT pg_temp.expect('NEWLY_JOINED','a',pg_temp.f('b',false,0)||pg_temp.f('c',true,0));
DO $$ BEGIN
 IF has_function_privilege('anon','public.multilevel_preview_friends_v2(text,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.multilevel_preview_friends_v2(text,text)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.multilevel_preview_friends_v2(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'FRIENDS_ACCESS'; END IF;
END $$;
ROLLBACK;
