-- Operator-only, read-only participation report. Run against Production mainnet.
-- No payout, eligibility, mission or referral state changes.
-- Active retry projection takes precedence; never fall back to legacy after a retry.
WITH candidates AS MATERIALIZED (
  SELECT i.*, row_number() OVER (ORDER BY i.invite_code) AS rn
  FROM public.invitations i
  WHERE i.activation_network='mainnet' AND i.status='ACTIVATING'
    AND i.reward_status='PENDING' AND i.invitee_wallet IS NOT NULL
    AND i.ineligible_at IS NULL AND i.slot_released_at IS NULL
    AND i.sybil_status NOT IN ('BLOCKED','REVIEW')
    AND NOT EXISTS (SELECT 1 FROM public.sybil_v2_wallet_restrictions w
      WHERE w.network=i.activation_network AND lower(w.wallet_address)=lower(i.invitee_wallet) AND w.status='ACTIVE')
    AND NOT EXISTS (SELECT 1 FROM public.sybil_v2_referral_assessments s
      WHERE s.network=i.activation_network AND s.invite_code=i.invite_code AND s.state IN ('RESTRICTED','HOLD'))
    AND NOT EXISTS (SELECT 1 FROM public.analytics_excluded_wallets x
      WHERE x.active AND lower(x.wallet_address)=lower(i.invitee_wallet))
), batches AS (
  SELECT array_agg(invite_code ORDER BY invite_code) codes FROM candidates GROUP BY (rn-1)/100
), retry AS MATERIALIZED (
  SELECT p.value AS p FROM batches b
  CROSS JOIN LATERAL jsonb_array_elements(public.read_mission_auto_reset_progress_v1('mainnet',b.codes)) p(value)
), states AS MATERIALIZED (
  SELECT c.*,public.read_invitation_mission_retry_state_v1(c.invite_code,'mainnet') AS m
  FROM candidates c
), effective AS (
  SELECT s.invite_code, lower(s.invitee_wallet) AS wallet,
    (s.m->>'currentRoundId')::bigint AS current_round,
    (s.m->>'attemptRoundId')::bigint AS attempt_round,
    s.m->>'state' AS window_state,
    CASE WHEN r.p IS NOT NULL THEN 'RETRY' WHEN s.m->>'latestAttemptNo' IS NULL THEN 'ORIGINAL' ELSE 'MISSING_RETRY' END AS source,
    CASE WHEN r.p IS NOT NULL THEN (r.p->>'appsCompleted')::int WHEN s.m->>'latestAttemptNo' IS NULL THEN s.apps_completed END AS apps,
    CASE WHEN r.p IS NOT NULL THEN (r.p->>'vot3Converted')::boolean WHEN s.m->>'latestAttemptNo' IS NULL THEN s.vot3_converted END AS vot3,
    CASE WHEN r.p IS NOT NULL THEN coalesce((r.p->>'voteObserved')::boolean,(r.p->>'voteCompleted')::boolean) WHEN s.m->>'latestAttemptNo' IS NULL THEN s.vote_completed END AS vote,
    coalesce((SELECT upper(c.country_code) FROM public.referral_activation_country_facts c WHERE c.source_invitation_id=s.id AND c.country_code ~* '^[A-Z]{2}$' ORDER BY c.observed_at DESC LIMIT 1),
    (SELECT upper(c.country_code) FROM public.referral_acquisition_country_facts c WHERE c.source_invitation_id=s.id AND c.country_code ~* '^[A-Z]{2}$' ORDER BY c.observed_at DESC LIMIT 1),
    (SELECT upper(c.country_code) FROM public.referral_country_recovery_facts c WHERE c.source_invitation_id=s.id AND c.country_code ~* '^[A-Z]{2}$' ORDER BY c.observed_at DESC LIMIT 1),'UNKNOWN') AS country
  FROM states s LEFT JOIN retry r ON r.p->>'inviteCode'=s.invite_code
), classified AS (
  SELECT *, CASE WHEN window_state NOT IN ('DAPP_WINDOW','VOTE_WINDOW') OR window_state IS NULL THEN 'WINDOW_EXCLUDED'
    WHEN source='MISSING_RETRY' OR apps IS NULL OR apps NOT BETWEEN 0 AND 3 THEN 'UNVERIFIED'
    WHEN apps=0 THEN 'WAITING' ELSE 'IN_PROGRESS' END AS category
  FROM effective
), ranked AS (
  SELECT *,row_number() OVER(PARTITION BY wallet ORDER BY CASE category WHEN 'IN_PROGRESS' THEN 0 WHEN 'WAITING' THEN 1 ELSE 2 END,attempt_round DESC NULLS LAST,apps DESC NULLS LAST,invite_code) AS wallet_rank
  FROM classified
)
SELECT now() AS checked_at,max(current_round) AS current_round,
  count(*) FILTER(WHERE category='IN_PROGRESS' AND wallet_rank=1) AS in_progress,
  count(*) FILTER(WHERE category='IN_PROGRESS' AND source='ORIGINAL' AND wallet_rank=1) AS original_in_progress,
  count(*) FILTER(WHERE category='IN_PROGRESS' AND source='RETRY' AND wallet_rank=1) AS retry_in_progress,
  count(*) FILTER(WHERE category='WAITING' AND wallet_rank=1) AS waiting,
  count(*) FILTER(WHERE category='UNVERIFIED') AS unverified_rows,
  count(*) FILTER(WHERE category='WINDOW_EXCLUDED') AS excluded_window_rows,
  count(*) FILTER(WHERE wallet_rank>1) AS duplicate_wallet_rows,
  coalesce(jsonb_agg(jsonb_build_object('inviteCode',invite_code,'country',country,'apps',apps,'vot3',vot3,'voteObserved',vote,'source',source,'attemptRound',attempt_round,'window',window_state) ORDER BY apps DESC,invite_code)
    FILTER(WHERE category='IN_PROGRESS' AND wallet_rank=1),'[]'::jsonb) AS participants
FROM ranked;
