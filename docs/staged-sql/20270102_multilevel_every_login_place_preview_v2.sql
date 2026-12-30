-- Keeps the country of every verified login, not only of inviters whose friend has already finished.
-- Login records are deleted a day after they end, so a country must be kept while the login still exists.
-- Only a country confirmed by the edge is kept, never an estimate, and the first one stays. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $guard$ BEGIN
 IF to_regclass('veinvite_multilevel_staging.inviter_country_v2') IS NULL THEN RAISE EXCEPTION 'INVITER_PLACE_NOT_INSTALLED'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION veinvite_multilevel_staging.keep_login_country_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO veinvite_multilevel_staging.inviter_country_v2(wallet,country,observed_at)
 VALUES(lower(NEW.wallet_address),NEW.country_code,NEW.country_observed_at) ON CONFLICT (wallet) DO NOTHING;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 -- A login never fails because of its country. The refresh of the rankings tries again.
 RAISE WARNING 'LOGIN_COUNTRY_NOT_KEPT %',SQLSTATE;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.keep_login_country_v2() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS wallet_auth_sessions_keep_login_country ON public.wallet_auth_sessions;
CREATE TRIGGER wallet_auth_sessions_keep_login_country
 AFTER INSERT OR UPDATE OF country_code,country_source,country_observed_at ON public.wallet_auth_sessions
 FOR EACH ROW WHEN (NEW.country_source='TRUSTED_EDGE' AND NEW.country_code ~ '^[A-Z]{2}$' AND NEW.country_code<>'ZZ'
  AND NEW.country_observed_at IS NOT NULL AND NEW.wallet_address ~* '^0x[0-9a-f]{40}$')
 EXECUTE FUNCTION veinvite_multilevel_staging.keep_login_country_v2();

-- The refresh of the rankings looks at all logins too. Everything else in it stays.
DO $fix$
DECLARE src text:=pg_get_functiondef('veinvite_multilevel_staging.refresh_facts_v2()'::regprocedure);
 old text:='AND EXISTS(SELECT FROM public.invitations i WHERE i.status=''COMPLETED'' AND lower(i.inviter_wallet)=lower(s.wallet_address))';
BEGIN
 IF position(old in src)>0 THEN EXECUTE replace(src,old,'');
 ELSIF position('INSERT INTO veinvite_multilevel_staging.inviter_country_v2' in src)=0 THEN RAISE EXCEPTION 'UNEXPECTED_FUNCTION'; END IF;
END $fix$;

-- What the login records still hold today.
INSERT INTO veinvite_multilevel_staging.inviter_country_v2(wallet,country,observed_at)
SELECT DISTINCT ON (lower(s.wallet_address)) lower(s.wallet_address),s.country_code,s.country_observed_at
FROM public.wallet_auth_sessions s
WHERE s.country_source='TRUSTED_EDGE' AND s.country_code ~ '^[A-Z]{2}$' AND s.country_code<>'ZZ'
 AND s.country_observed_at IS NOT NULL AND s.wallet_address ~* '^0x[0-9a-f]{40}$'
ORDER BY lower(s.wallet_address),s.country_observed_at
ON CONFLICT (wallet) DO NOTHING;
COMMENT ON TABLE veinvite_multilevel_staging.inviter_country_v2 IS
 'First country confirmed by the edge for every wallet that logged in, whether or not it has invited anyone.';

COMMIT;
