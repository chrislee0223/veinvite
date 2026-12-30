-- Disposable database only. Synthetic wallets, always rolled back.
-- A country is kept at the login itself, for everyone, and outlives the login record.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
CREATE FUNCTION pg_temp.w(x text) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||repeat(x,40) $$;
CREATE FUNCTION pg_temp.expect(label text,want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; BEGIN
 SELECT string_agg(substr(wallet,3,1)||'='||country,' ' ORDER BY wallet) INTO got FROM inviter_country_v2
 WHERE wallet IN (pg_temp.w('a'),pg_temp.w('b'),pg_temp.w('c'),pg_temp.w('d'));
 IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: % instead of %',label,got,want; END IF; END $$;
-- Nobody here has invited anyone. The app inserts the login first and adds the country a moment later.
INSERT INTO public.wallet_auth_sessions(wallet_address,country_code,country_source,country_observed_at) VALUES
 (pg_temp.w('a'),'UNKNOWN','UNKNOWN',NULL),(pg_temp.w('b'),'NG','TRUSTED_EDGE',now()),
 (pg_temp.w('c'),'ZZ','TRUSTED_EDGE',now()),(pg_temp.w('d'),'DE','UNKNOWN',now());
SELECT pg_temp.expect('LOGIN','b=NG');
UPDATE public.wallet_auth_sessions SET country_code='KR',country_source='TRUSTED_EDGE',country_observed_at=now() WHERE wallet_address=pg_temp.w('a');
SELECT pg_temp.expect('COUNTRY_ADDED','a=KR b=NG');
UPDATE public.wallet_auth_sessions SET country_code='US',country_observed_at=now() WHERE wallet_address=pg_temp.w('a');
DELETE FROM public.wallet_auth_sessions WHERE wallet_address IN (pg_temp.w('a'),pg_temp.w('b'));
SELECT refresh_facts_v2();
SELECT pg_temp.expect('LOGIN_GONE','a=KR b=NG');
-- The refresh catches a login that the trigger missed, also without any invitation.
ALTER TABLE public.wallet_auth_sessions DISABLE TRIGGER wallet_auth_sessions_keep_login_country;
UPDATE public.wallet_auth_sessions SET country_code='FR',country_source='TRUSTED_EDGE',country_observed_at=now() WHERE wallet_address=pg_temp.w('d');
SELECT pg_temp.expect('MISSED','a=KR b=NG');
SELECT refresh_facts_v2();
SELECT pg_temp.expect('CAUGHT_UP','a=KR b=NG d=FR');
ALTER TABLE public.wallet_auth_sessions ENABLE TRIGGER wallet_auth_sessions_keep_login_country;
-- A login goes through even when its country cannot be kept.
ALTER TABLE inviter_country_v2 ADD CONSTRAINT refuse_all CHECK (country<>'IT');
UPDATE public.wallet_auth_sessions SET country_code='IT',country_source='TRUSTED_EDGE',country_observed_at=now() WHERE wallet_address=pg_temp.w('c');
SELECT pg_temp.expect('REFUSED','a=KR b=NG d=FR');
DO $$ BEGIN
 IF (SELECT country_code FROM public.wallet_auth_sessions WHERE wallet_address=pg_temp.w('c'))<>'IT' THEN RAISE EXCEPTION 'LOGIN_BROKEN'; END IF;
 IF has_function_privilege('service_role','veinvite_multilevel_staging.keep_login_country_v2()','EXECUTE')
  OR has_table_privilege('service_role','veinvite_multilevel_staging.inviter_country_v2','SELECT') THEN RAISE EXCEPTION 'PLACE_ACCESS'; END IF;
END $$;
ROLLBACK;
