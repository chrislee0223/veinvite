-- Read-only. Countries of inviters whose link was used, and of invited friends: confirmed, guessed or unknown.
-- Order: a location confirmed at a login or at joining, then the app language the person chose, but only where it
-- points to one country (the same three as the country ranking). A guess is reported as a guess and never stored.
WITH people AS (
  SELECT DISTINCT 'inviter' AS side, lower(inviter_wallet) AS wallet FROM public.invitations
  WHERE inviter_wallet IS NOT NULL AND invitee_wallet IS NOT NULL
  UNION
  SELECT DISTINCT 'friend', lower(invitee_wallet) FROM public.invitations WHERE invitee_wallet IS NOT NULL
), joined AS (
  SELECT DISTINCT ON (lower(i.invitee_wallet)) lower(i.invitee_wallet) AS wallet, f.country_code
  FROM public.invitations i CROSS JOIN LATERAL (
    SELECT 1 AS pick, country_code FROM public.referral_activation_country_facts
      WHERE source_invitation_id = i.id AND country_source IN ('TRUSTED_EDGE', 'OPERATOR_VERIFIED')
    UNION ALL SELECT 2, country_code FROM public.referral_acquisition_country_facts
      WHERE source_invitation_id = i.id AND country_source = 'TRUSTED_EDGE'
    UNION ALL SELECT 3, country_code FROM public.referral_country_recovery_facts
      WHERE source_invitation_id = i.id AND country_source = 'TRUSTED_EDGE'
  ) f WHERE f.country_code ~ '^[A-Z]{2}$' ORDER BY lower(i.invitee_wallet), f.pick
), judged AS (
  SELECT p.side, coalesce(j.country_code, c.country) AS confirmed,
    CASE lower(l.language) WHEN 'ko' THEN 'KR' WHEN 'ja' THEN 'JP' WHEN 'tr' THEN 'TR' END AS guess
  FROM people p LEFT JOIN joined j USING (wallet)
  LEFT JOIN veinvite_five_level.inviter_country_v2 c USING (wallet)
  LEFT JOIN public.wallet_preferences l ON l.wallet_address = p.wallet
), counted AS (
  SELECT side, CASE WHEN confirmed IS NOT NULL THEN 'confirmed' WHEN guess IS NOT NULL THEN 'guessed_from_language' ELSE 'unknown' END AS basis,
    coalesce(confirmed, guess, '-') AS country, count(*) AS people
  FROM judged GROUP BY 1, 2, 3
)
SELECT side, basis, sum(people) AS people, jsonb_object_agg(country, people) AS countries FROM counted GROUP BY 1, 2 ORDER BY 1, 2;
