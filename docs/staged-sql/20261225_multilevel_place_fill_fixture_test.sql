-- Disposable database only. Synthetic wallets, always rolled back.
-- An unknown country fills itself after a later visit, and only a chosen language stands in for it.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
CREATE FUNCTION pg_temp.w(x text) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||repeat(x,40) $$;
CREATE FUNCTION pg_temp.expect(label text,want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; BEGIN
 PERFORM refresh_facts_v2();
 SELECT string_agg(concat_ws(':',r->>'id',r->>'invited'),' ' ORDER BY r->>'id') INTO got
  FROM jsonb_array_elements(public.multilevel_preview_ranks_v2('testnet-staging',true,true,'invited',0)->'rows') r;
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: % instead of %',label,got,want; END IF; END $$;
SELECT start_v2('testnet-staging',100,600,now()-interval '3 days');
INSERT INTO pool_windows_v2 VALUES('testnet-staging',100,now()-interval '1 day',now()+interval '6 days',0);
-- b settled earlier, c joined this round. Both have no country yet. b was stored with a browser default.
INSERT INTO members_v2(network,wallet,inviter,first_round,chosen_language) VALUES
 ('testnet-staging',pg_temp.w('a'),NULL,89,NULL),('testnet-staging',pg_temp.w('b'),pg_temp.w('a'),90,'tr');
INSERT INTO public.invitations(id,invite_code,activation_network,inviter_wallet,invitee_wallet,status,reward_status,sybil_status,
 activation_block,activated_at,vote_round_id) VALUES
 (9301,'HHH3333','testnet-staging',pg_temp.w('b'),pg_temp.w('c'),'COMPLETED','PENDING','CLEAR',610,now()-interval '2 days',100),
 (9302,'JJJ3333','testnet-staging',pg_temp.w('a'),pg_temp.w('b'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90);
INSERT INTO public.referral_activation_country_facts(source_invitation_id,country_code,country_source) VALUES
 (9301,'UNKNOWN','UNKNOWN'),(9302,'UNKNOWN','UNKNOWN');
SELECT pg_temp.expect('NOTHING_KNOWN','Unknown:2');
INSERT INTO public.wallet_preferences(wallet_address,language) VALUES(pg_temp.w('b'),'ja'),(pg_temp.w('c'),'en');
SELECT pg_temp.expect('CHOSEN_LANGUAGE','JP:1 Unknown:1');
INSERT INTO public.referral_country_recovery_facts(source_invitation_id,country_code,country_source) VALUES(9302,'KR','TRUSTED_EDGE');
INSERT INTO public.referral_acquisition_country_facts(source_invitation_id,country_code,country_source) VALUES(9301,'TR','TRUSTED_EDGE');
SELECT pg_temp.expect('LATER_VISIT','KR:1 TR:1');
DO $$ BEGIN
 IF has_table_privilege('service_role','veinvite_multilevel_staging.member_place_v2','SELECT') THEN RAISE EXCEPTION 'PLACE_ACCESS'; END IF;
END $$;
ROLLBACK;
