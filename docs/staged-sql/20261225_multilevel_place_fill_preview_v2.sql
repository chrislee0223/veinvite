-- Apply after live_results_preview_v2. Preview only. Rankings only: no amount, claim or seal reads this.
-- Someone whose country was not known when they finished moves out of Unknown by themselves once the
-- app has recorded it on a later visit. Nothing is copied or edited, so no new record is collected.
BEGIN;
DO $guard$ BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet')
    OR veinvite_multilevel_staging.enabled_v2('mainnet')
    OR to_regclass('veinvite_multilevel_staging.member_source_v2') IS NULL
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END; $guard$;

-- Country: at the finish, else in the first week, else the first later visit. The same order as the live app.
-- Language: only one the person chose themselves (decision 52). A browser default never decides a country.
CREATE VIEW veinvite_multilevel_staging.member_place_v2 AS
 SELECT DISTINCT ON (network,wallet) network,wallet,country,language FROM (
  SELECT i.activation_network AS network,lower(i.invitee_wallet) AS wallet,i.id,
   CASE WHEN f.country_source IN ('TRUSTED_EDGE','OPERATOR_VERIFIED') AND f.country_code ~ '^[A-Z]{2}$' THEN f.country_code
    WHEN a.country_source='TRUSTED_EDGE' AND a.country_code ~ '^[A-Z]{2}$' THEN a.country_code
    WHEN r.country_source='TRUSTED_EDGE' AND r.country_code ~ '^[A-Z]{2}$' THEN r.country_code END AS country,
   lower(p.language) AS language
  FROM public.invitations i
  LEFT JOIN public.referral_activation_country_facts f ON f.source_invitation_id=i.id
  LEFT JOIN public.referral_acquisition_country_facts a ON a.source_invitation_id=i.id
  LEFT JOIN public.referral_country_recovery_facts r ON r.source_invitation_id=i.id
  LEFT JOIN public.wallet_preferences p ON p.wallet_address=lower(i.invitee_wallet)
  WHERE i.status='COMPLETED' AND i.invitee_wallet IS NOT NULL
 ) x ORDER BY network,wallet,(country IS NULL),id;

-- As before, except for the last two columns of the first two parts.
CREATE OR REPLACE VIEW veinvite_multilevel_staging.member_source_v2 AS
 SELECT m.network,m.wallet,m.inviter,m.first_round,m.blocked,m.legacy_base,coalesce(m.country,p.country) AS country,
  CASE WHEN p.wallet IS NULL THEN m.chosen_language ELSE p.language END AS chosen_language
 FROM veinvite_multilevel_staging.members_v2 m
 LEFT JOIN veinvite_multilevel_staging.member_place_v2 p ON p.network=m.network AND p.wallet=m.wallet
 WHERE NOT EXISTS(SELECT FROM veinvite_multilevel_staging.live_joins_v2 j WHERE j.network=m.network AND j.wallet=m.wallet)
 UNION ALL
 SELECT j.network,j.wallet,j.inviter,j.round_id,false,coalesce(m.legacy_base,0),p.country,p.language
 FROM veinvite_multilevel_staging.live_joins_v2 j
 LEFT JOIN veinvite_multilevel_staging.members_v2 m ON m.network=j.network AND m.wallet=j.wallet
 LEFT JOIN veinvite_multilevel_staging.member_place_v2 p ON p.network=j.network AND p.wallet=j.wallet
 UNION ALL
 SELECT DISTINCT j.network,j.inviter,NULL::text,j.first_round-1,
  veinvite_multilevel_staging.barred_v2(j.network,j.inviter),0::numeric,NULL::text,NULL::text
 FROM veinvite_multilevel_staging.live_joins_v2 j
 WHERE NOT EXISTS(SELECT FROM veinvite_multilevel_staging.members_v2 m WHERE m.network=j.network AND m.wallet=j.inviter)
  AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.live_joins_v2 k WHERE k.network=j.network AND k.wallet=j.inviter);
REVOKE ALL ON veinvite_multilevel_staging.member_place_v2,veinvite_multilevel_staging.member_source_v2
 FROM PUBLIC,anon,authenticated,service_role;
SELECT veinvite_multilevel_staging.refresh_facts_v2();
COMMIT;
