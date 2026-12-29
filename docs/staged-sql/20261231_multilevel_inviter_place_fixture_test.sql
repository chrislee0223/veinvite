-- Disposable database only. Synthetic wallets, always rolled back.
-- An inviter gets the country of a verified login and keeps the first one. An early friend counts by the saved language.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
CREATE FUNCTION pg_temp.w(x text) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||repeat(x,40) $$;
CREATE FUNCTION pg_temp.expect(label text,want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; BEGIN
 PERFORM refresh_facts_v2();
 SELECT string_agg(wallet||'='||region,' ' ORDER BY wallet) INTO got FROM (SELECT substr(wallet,3,1) AS wallet,region
  FROM member_facts_v2 WHERE network='testnet-staging' AND wallet IN (pg_temp.w('a'),pg_temp.w('b'),pg_temp.w('c'))) x;
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: % instead of %',label,got,want; END IF; END $$;
SELECT start_v2('testnet-staging',100,600,now()-interval '3 days');
INSERT INTO pool_windows_v2 VALUES('testnet-staging',100,now()-interval '1 day',now()+interval '6 days',0);
-- a invited b and c, and was never invited. b and c finished before the first five-level round.
INSERT INTO public.invitations(id,invite_code,activation_network,inviter_wallet,invitee_wallet,status,reward_status,sybil_status,
 activation_block,activated_at,vote_round_id) VALUES
 (9401,'KKK3333','testnet-staging',pg_temp.w('a'),pg_temp.w('b'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90),
 (9402,'LLL3333','testnet-staging',pg_temp.w('a'),pg_temp.w('c'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90);
INSERT INTO public.referral_activation_country_facts(source_invitation_id,country_code,country_source) VALUES
 (9401,'UNKNOWN','UNKNOWN'),(9402,'UNKNOWN','UNKNOWN');
-- A browser default never decides a country. A language saved on the phone does.
INSERT INTO public.referral_activation_language_facts(source_invitation_id,language_code,language_source) VALUES
 (9401,'tr','LOCAL_STORAGE'),(9402,'tr','BROWSER_AUTO');
SELECT pg_temp.expect('EARLY_FRIEND','a=Unknown b=TR c=Unknown');
-- An untrusted login says nothing, a trusted one does, and the record outlives the login.
INSERT INTO public.wallet_auth_sessions(wallet_address,country_code,country_source,country_observed_at) VALUES
 (pg_temp.w('a'),'DE','UNKNOWN',now()-interval '3 days');
SELECT pg_temp.expect('UNTRUSTED','a=Unknown b=TR c=Unknown');
INSERT INTO public.wallet_auth_sessions(wallet_address,country_code,country_source,country_observed_at) VALUES
 (pg_temp.w('a'),'NG','TRUSTED_EDGE',now()-interval '2 days'),(pg_temp.w('a'),'US','TRUSTED_EDGE',now()-interval '1 day'),
 (pg_temp.w('d'),'FR','TRUSTED_EDGE',now()-interval '1 day');
SELECT pg_temp.expect('INVITER_LOGIN','a=NG b=TR c=Unknown');
DELETE FROM public.wallet_auth_sessions WHERE country_code='NG';
SELECT pg_temp.expect('LOGIN_GONE','a=NG b=TR c=Unknown');
-- A confirmed country replaces the estimate.
INSERT INTO public.referral_country_recovery_facts(source_invitation_id,country_code,country_source) VALUES(9401,'KR','TRUSTED_EDGE');
SELECT pg_temp.expect('CONFIRMED','a=NG b=KR c=Unknown');
DO $$ BEGIN
 IF (SELECT count(*) FROM inviter_country_v2)<>1 THEN RAISE EXCEPTION 'ONLY_INVITERS'; END IF;
 IF has_table_privilege('service_role','veinvite_multilevel_staging.inviter_country_v2','SELECT')
  OR has_table_privilege('service_role','veinvite_multilevel_staging.member_place_v2','SELECT') THEN RAISE EXCEPTION 'PLACE_ACCESS'; END IF;
END $$;
ROLLBACK;
