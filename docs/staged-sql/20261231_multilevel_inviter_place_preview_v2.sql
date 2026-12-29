-- Rankings only: no amount, claim or seal reads this.
-- 1. An inviter who was never invited had no country at all. The country of a verified login is kept once
--    per inviter, because login records are deleted soon after they end. The first one stays.
-- 2. A friend from before the country records counts by the language that was saved on the phone when the
--    mission was finished. It remains an estimate: no country is recorded, and a real one replaces it.
BEGIN;
DO $guard$ BEGIN
 IF to_regclass('veinvite_multilevel_staging.member_place_v2') IS NULL THEN RAISE EXCEPTION 'PLACES_NOT_INSTALLED'; END IF;
 IF to_regclass('veinvite_multilevel_staging.inviter_country_v2') IS NOT NULL THEN RAISE EXCEPTION 'INVITER_PLACE_ALREADY_APPLIED'; END IF;
END; $guard$;

CREATE TABLE veinvite_multilevel_staging.inviter_country_v2(
 wallet text PRIMARY KEY CHECK(wallet ~ '^0x[0-9a-f]{40}$'),
 country text NOT NULL CHECK(country ~ '^[A-Z]{2}$' AND country<>'ZZ'),
 observed_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE veinvite_multilevel_staging.inviter_country_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.inviter_country_v2 FROM PUBLIC,anon,authenticated,service_role;

-- The refresh of the rankings keeps new countries just before it reads them.
DO $fix$
DECLARE src text; old text:=' REFRESH MATERIALIZED VIEW CONCURRENTLY veinvite_multilevel_staging.member_facts_v2;';
BEGIN
 src:=pg_get_functiondef('veinvite_multilevel_staging.refresh_facts_v2()'::regprocedure);
 IF (length(src)-length(replace(src,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'UNEXPECTED_FUNCTION'; END IF;
 EXECUTE replace(src,old,$new$ INSERT INTO veinvite_multilevel_staging.inviter_country_v2(wallet,country,observed_at)
 SELECT DISTINCT ON (lower(s.wallet_address)) lower(s.wallet_address),s.country_code,s.country_observed_at
 FROM public.wallet_auth_sessions s
 WHERE s.country_source='TRUSTED_EDGE' AND s.country_code ~ '^[A-Z]{2}$' AND s.country_code<>'ZZ'
  AND s.country_observed_at IS NOT NULL AND s.wallet_address ~* '^0x[0-9a-f]{40}$'
  AND EXISTS(SELECT FROM public.invitations i WHERE i.status='COMPLETED' AND lower(i.inviter_wallet)=lower(s.wallet_address))
 ORDER BY lower(s.wallet_address),s.country_observed_at
 ON CONFLICT (wallet) DO NOTHING;
$new$||old);
END $fix$;

CREATE OR REPLACE VIEW veinvite_multilevel_staging.member_place_v2 AS
 SELECT DISTINCT ON (network,wallet) network,wallet,country,language FROM (
  SELECT 1 AS pick,i.activation_network AS network,lower(i.invitee_wallet) AS wallet,i.id,
   CASE WHEN f.country_source IN ('TRUSTED_EDGE','OPERATOR_VERIFIED') AND f.country_code ~ '^[A-Z]{2}$' THEN f.country_code
    WHEN a.country_source='TRUSTED_EDGE' AND a.country_code ~ '^[A-Z]{2}$' THEN a.country_code
    WHEN r.country_source='TRUSTED_EDGE' AND r.country_code ~ '^[A-Z]{2}$' THEN r.country_code END AS country,
   lower(coalesce(p.language,CASE WHEN g.language_source IN ('MANUAL_SELECTION','LOCAL_STORAGE','WALLET_PREFERENCE')
    THEN g.language_code END)) AS language
  FROM public.invitations i
  LEFT JOIN public.referral_activation_country_facts f ON f.source_invitation_id=i.id
  LEFT JOIN public.referral_acquisition_country_facts a ON a.source_invitation_id=i.id
  LEFT JOIN public.referral_country_recovery_facts r ON r.source_invitation_id=i.id
  LEFT JOIN public.referral_activation_language_facts g ON g.source_invitation_id=i.id
  LEFT JOIN public.wallet_preferences p ON p.wallet_address=lower(i.invitee_wallet)
  WHERE i.status='COMPLETED' AND i.invitee_wallet IS NOT NULL
  UNION ALL
  SELECT 2,i.activation_network,lower(i.inviter_wallet),i.id,c.country,lower(p.language)
  FROM public.invitations i
  LEFT JOIN veinvite_multilevel_staging.inviter_country_v2 c ON c.wallet=lower(i.inviter_wallet)
  LEFT JOIN public.wallet_preferences p ON p.wallet_address=lower(i.inviter_wallet)
  WHERE i.status='COMPLETED' AND i.inviter_wallet IS NOT NULL
 ) x ORDER BY network,wallet,(country IS NULL),(language IS NULL),pick,id;
REVOKE ALL ON veinvite_multilevel_staging.member_place_v2 FROM PUBLIC,anon,authenticated,service_role;
SELECT veinvite_multilevel_staging.refresh_facts_v2();
COMMIT;
