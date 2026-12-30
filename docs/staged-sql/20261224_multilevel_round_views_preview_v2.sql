-- Apply after expiry_preview_v2. Preview only. No signer, transfer, funding or payout change.
BEGIN;
DO $guard$ BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet')
    OR veinvite_multilevel_staging.enabled_v2('mainnet')
    OR to_regprocedure('veinvite_multilevel_staging.unique_pool_window_v2(text,timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END; $guard$;

-- The projections hold only the rounds open when they were refreshed. Record which
-- rounds they cover, so a new round is not displayed as a round without any results.
CREATE TABLE veinvite_multilevel_staging.facts_rounds_v2(
 network text NOT NULL, round_id bigint NOT NULL, refreshed timestamptz NOT NULL,
 PRIMARY KEY(network,round_id),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.pool_windows_v2 ON DELETE CASCADE
);
ALTER TABLE veinvite_multilevel_staging.facts_rounds_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.facts_rounds_v2 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION veinvite_multilevel_staging.facts_ready_v2(net text,r bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM veinvite_multilevel_staging.facts_rounds_v2 WHERE network=net AND round_id=r);
$$;

-- Nested loops re-read the member source once per member, which passes the 8 s
-- API limit as members grow. Every later version must keep this setting.
CREATE OR REPLACE FUNCTION veinvite_multilevel_staging.refresh_facts_v2()
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog SET enable_nestloop=off AS $$
DECLARE covered jsonb;
BEGIN
 -- One refresh at a time. Read the windows first: a window added later is not claimed as covered.
 PERFORM pg_advisory_xact_lock(hashtextextended('facts-v2',0));
 SELECT coalesce(jsonb_agg(jsonb_build_object('n',network,'r',round_id)),'[]'::jsonb) INTO covered
 FROM veinvite_multilevel_staging.pool_windows_v2
 WHERE opens<=statement_timestamp() AND closes>statement_timestamp();
 -- Readers keep the previous complete projection until this transaction commits.
 REFRESH MATERIALIZED VIEW CONCURRENTLY veinvite_multilevel_staging.member_facts_v2;
 REFRESH MATERIALIZED VIEW CONCURRENTLY veinvite_multilevel_staging.network_facts_v2;
 DELETE FROM veinvite_multilevel_staging.facts_rounds_v2;
 INSERT INTO veinvite_multilevel_staging.facts_rounds_v2
 SELECT c->>'n',(c->>'r')::bigint,statement_timestamp() FROM jsonb_array_elements(covered) c;
END;
$$;

-- Called by the existing workers. Refreshes a new round at once, then about every 30 minutes.
CREATE FUNCTION public.multilevel_preview_facts_v2(p_network text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w record;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 SELECT * INTO w FROM veinvite_multilevel_staging.unique_pool_window_v2(p_network,statement_timestamp());
 IF NOT FOUND THEN RETURN 'WINDOW_REQUIRED'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('facts-v2',0)) THEN RETURN 'BUSY'; END IF;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.facts_rounds_v2 WHERE network=p_network
   AND round_id=w.round_id AND refreshed>statement_timestamp()-interval '25 minutes')
 THEN RETURN 'CURRENT'; END IF;
 PERFORM veinvite_multilevel_staging.refresh_facts_v2();
 RETURN 'REFRESHED';
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.facts_ready_v2(text,bigint),
 veinvite_multilevel_staging.refresh_facts_v2() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.multilevel_preview_facts_v2(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_facts_v2(text) TO service_role;

-- NULL until the current round is covered. Rankings are otherwise unchanged.
CREATE OR REPLACE FUNCTION public.multilevel_preview_ranks_v2(p_network text,p_country boolean,p_all boolean,p_sort text,p_page integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH window_now AS (
  SELECT round_id,closes FROM veinvite_multilevel_staging.pool_windows_v2
  WHERE network=p_network AND opens<=statement_timestamp() AND closes>statement_timestamp()
 ), members AS (
  SELECT m.* FROM veinvite_multilevel_staging.member_facts_v2 m JOIN window_now USING(round_id)
  WHERE m.network=p_network AND NOT m.blocked
 ), payments AS (
  SELECT c.wallet,sum((b->>'baseClaimWei')::numeric) FILTER(WHERE b->>'category'='onboarding') AS onboarding,
    sum((b->>'baseClaimWei')::numeric) FILTER(WHERE b->>'category'='active') AS activity,
    sum((b->>'baseClaimWei')::numeric) FILTER(WHERE b->>'category'='leader') AS leader
  FROM veinvite_multilevel_staging.wallet_claims_v2 c CROSS JOIN LATERAL jsonb_array_elements(c.breakdown) b
  WHERE p_all AND NOT p_country AND c.network=p_network AND c.confirmed IS NOT NULL GROUP BY c.wallet
 ), invites AS (
   SELECT root,coalesce(sum(CASE WHEN p_all THEN total-blocked ELSE fresh END) FILTER(WHERE depth=1),0) AS invited,
     sum(CASE WHEN p_all THEN lifetime ELSE active END) AS active
   FROM veinvite_multilevel_staging.network_facts_v2 JOIN window_now USING(round_id)
   WHERE network=p_network AND NOT p_country GROUP BY root
 ), stats AS (
   SELECT m.wallet AS id,coalesce(i.invited,0) AS invited,coalesce(i.active,0) AS active,
    coalesce(p.onboarding,0)+m.legacy_base AS onboarding,coalesce(p.activity,0) AS activity,
    coalesce(p.leader,0) AS leader,EXISTS(SELECT FROM veinvite_multilevel_staging.entitlements e
      JOIN veinvite_multilevel_staging.round_books b USING(network,policy_version,round_id)
      WHERE e.network=p_network AND e.round_id=m.round_id-1 AND b.lifecycle='SEALED'
       AND e.category='leader' AND e.recipient_wallet=m.wallet) AS trophy
   FROM members m LEFT JOIN invites i ON i.root=m.wallet LEFT JOIN payments p USING(wallet)
   WHERE NOT p_country
   UNION ALL
   SELECT region,count(*) FILTER(WHERE inviter IS NOT NULL AND (p_all OR first_round=round_id)),
    count(*) FILTER(WHERE inviter IS NOT NULL AND CASE WHEN p_all THEN ever_active ELSE current_active END),0,0,0,false
   FROM members WHERE p_country GROUP BY region
 ), ranked AS (
   SELECT *,rank() OVER(ORDER BY CASE
    WHEN p_country AND p_sort<>'invited' THEN active WHEN p_country OR NOT p_all THEN invited
    WHEN p_sort='onboarding' THEN onboarding WHEN p_sort='activity' THEN activity
    WHEN p_sort='leader' THEN leader ELSE onboarding+activity+leader END DESC) AS place
   FROM stats WHERE invited+active>0 OR (p_all AND onboarding+activity+leader>0)
 ), page AS (
   SELECT * FROM ranked ORDER BY place,id LIMIT 26 OFFSET (greatest(0,least(p_page,100000))*25)
 )
 SELECT jsonb_build_object('round',(SELECT round_id FROM window_now),'closes',(SELECT closes FROM window_now),'rows',coalesce(jsonb_agg(
   jsonb_build_object('id',id,'invited',invited,'active',active,'rank',place,'trophy',trophy) ||
   CASE WHEN p_country OR NOT p_all THEN '{}'::jsonb ELSE jsonb_build_object(
   'total',(onboarding+activity+leader)::text,'onboarding',onboarding::text,
   'activity',activity::text,'leader',leader::text) END ORDER BY place,id),'[]'::jsonb)) FROM page
 HAVING veinvite_multilevel_staging.facts_ready_v2(p_network,(SELECT round_id FROM window_now));
$$;

-- An inviter without a joining record has a network too. Only a blocked root is withheld.
CREATE OR REPLACE FUNCTION public.multilevel_preview_stats_v2(p_network text,p_root text,p_self boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH current_pool AS (
   SELECT round_id,CASE WHEN veinvite_multilevel_staging.pool_status_v2(network,round_id)='READY' THEN pool END pool,closes FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=p_network
    AND opens<=statement_timestamp() AND closes>statement_timestamp()
 ), stats AS (
   SELECT p.round_id,d.depth,coalesce(f.total,0) AS total,coalesce(f.blocked,0) AS blocked,
   coalesce(f.active,0) AS active,coalesce(f.eligible,0) AS eligible,
   div(div(p.pool*30,100),greatest(1,(SELECT count(*) FROM veinvite_multilevel_staging.member_facts_v2 a
    WHERE a.network=p_network AND a.round_id=p.round_id AND a.current_active AND a.inviter IS NOT NULL))) AS unit
   FROM current_pool p CROSS JOIN generate_series(1,5) d(depth)
   LEFT JOIN veinvite_multilevel_staging.network_facts_v2 f ON f.network=p_network
    AND f.round_id=p.round_id AND f.root=p_root AND f.depth=d.depth
   WHERE veinvite_multilevel_staging.facts_ready_v2(p_network,p.round_id)
    AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.members_v2 m
     WHERE m.network=p_network AND m.wallet=p_root AND m.blocked)
 )
 SELECT jsonb_build_object('round',s.round_id,'poolState',veinvite_multilevel_staging.pool_status_v2(p_network,s.round_id),'closes',(SELECT closes FROM current_pool),'levels',jsonb_agg(jsonb_build_object(
   'depth',depth,'total',total,'blocked',blocked,'eligible',eligible,'active',active,
   'estimate',CASE WHEN p_self THEN (active*div(unit*(ARRAY[70,15,8,5,2])[depth],100))::text END
 ) ORDER BY depth),'qualified',CASE WHEN p_self THEN EXISTS(SELECT FROM veinvite_multilevel_staging.verified_round_activity v
  WHERE v.network=p_network AND v.round_id=s.round_id AND v.wallet=p_root) END)
 FROM stats s GROUP BY s.round_id;
$$;

-- The claim deadline lets an open screen check again when the round changes.
CREATE OR REPLACE FUNCTION public.multilevel_preview_list_wallet_v2(p_network text,p_wallet text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH claims AS (
  SELECT c.round_id,c.base,c.breakdown,c.confirmed,c.requested,b.closes,
    max(c.round_id) FILTER (WHERE c.confirmed IS NOT NULL) OVER () AS latest_confirmed
  FROM veinvite_multilevel_staging.wallet_claims_v2 c
  JOIN veinvite_multilevel_staging.wallet_rounds_v2 b USING(network,round_id)
  WHERE c.network=p_network AND c.wallet=p_wallet AND c.base>0 AND c.returned IS NULL
    AND b.opens<=statement_timestamp() AND veinvite_multilevel_staging.enabled_v2(p_network)
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'round',c.round_id,'closes',c.closes,'base',c.base::text,'breakdown',c.breakdown,
  'state',CASE WHEN c.confirmed IS NOT NULL THEN 'CONFIRMED' WHEN c.requested IS NOT NULL THEN 'RESERVED' ELSE 'OPEN' END,
  'offers',coalesce(s.offers,'[]'::jsonb),'shareResults',coalesce(s.results,'[]'::jsonb)
 ) ORDER BY c.round_id DESC),'[]'::jsonb)
 FROM claims c
 LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('category',o.category,'token',o.token,
    'amount',o.amount::text,'state',o.state,'deadline',c.confirmed+interval '24 hours',
    'checkAt',o.posted+interval '24 hours','registeredPost',o.post_id,'posted',o.posted,
    'review',CASE WHEN o.state='OFFERED' THEN statement_timestamp()>c.confirmed+interval '24 hours'
                  ELSE statement_timestamp()>=o.posted+interval '24 hours' END) ORDER BY o.pos)
    FILTER (WHERE o.state IN ('OFFERED','HOLDING')) AS offers,
   jsonb_agg(jsonb_build_object('category',o.category,'amount',o.amount::text,
    'reason',CASE WHEN o.state='RETURNED' AND f.amount=o.amount THEN o.return_reason END,
    'state',CASE WHEN o.state='RETURNED' AND f.amount=o.amount THEN 'RETURNED'
      WHEN o.state='VERIFIED' AND t.amount=o.amount AND r.id IS NOT NULL THEN 'PAID'
      WHEN o.state='VERIFIED' AND t.amount=o.amount THEN 'QUEUED'
      ELSE 'REVIEW' END) ORDER BY o.pos)
    FILTER (WHERE o.state IN ('VERIFIED','RETURNED')) AS results,
   bool_or(CASE WHEN o.state='VERIFIED' THEN r.id IS NULL OR t.amount IS DISTINCT FROM o.amount
                WHEN o.state='RETURNED' THEN f.amount IS DISTINCT FROM o.amount
                ELSE true END) AS unresolved
  FROM (
   SELECT x.*,CASE x.category WHEN 'onboarding' THEN 1 WHEN 'active' THEN 2 ELSE 3 END AS pos
   FROM veinvite_multilevel_staging.offers_v2 x
   WHERE x.network=p_network AND x.wallet=p_wallet AND x.round_id=c.round_id
  ) o
  LEFT JOIN veinvite_multilevel_staging.transfers_v2 t
   ON (t.network,t.round_id,t.wallet,t.leg)=(o.network,o.round_id,o.wallet,o.category)
  LEFT JOIN veinvite_multilevel_staging.receipts_v2 r ON r.id=t.id
  LEFT JOIN veinvite_multilevel_staging.refunds_v2 f
   ON (f.network,f.round_id,f.wallet,f.leg)=(o.network,o.round_id,o.wallet,o.category)
 ) s ON true
 WHERE c.closes>statement_timestamp() OR (c.requested IS NOT NULL AND c.confirmed IS NULL)
   OR s.unresolved OR (c.round_id=c.latest_confirmed AND s.results IS NOT NULL);
$$;

-- Adds FACTS_DELAY to the allowed codes. Alert transitions are otherwise unchanged.
CREATE OR REPLACE FUNCTION public.multilevel_preview_alarm_v2(p_network text,p_codes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous text[]; current_codes text[];
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_codes IS NULL OR cardinality(p_codes)>16
   OR EXISTS(SELECT FROM unnest(p_codes) x WHERE x IS NULL OR x NOT IN
   ('ROUND_NOT_OPEN','ROUND_FAILED','X_DISABLED','X_BUDGET_LIMIT','X_LINK_REQUIRED','X_UNAVAILABLE',
    'FUNDING_UNVERIFIED','HEALTH_UNAVAILABLE','PAYMENT_DELAY','X_REVIEW','EXPIRY_DELAY','FACTS_DELAY'))
 THEN RAISE EXCEPTION 'INVALID_ALARM'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alarms-v2:'||p_network,0));
 p_codes:=array_remove(p_codes,'PAYMENT_DELAY');
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.transfer_work_v2 w
    JOIN veinvite_multilevel_staging.transfers_v2 t USING(id)
    WHERE w.network=p_network AND t.created<=statement_timestamp()-interval '15 minutes')
 THEN p_codes:=array_append(p_codes,'PAYMENT_DELAY'); END IF;
 current_codes:=ARRAY(SELECT DISTINCT unnest(p_codes) ORDER BY 1);
 SELECT codes INTO previous FROM veinvite_multilevel_staging.worker_alarm_v2 WHERE network=p_network;
 INSERT INTO veinvite_multilevel_staging.worker_alarm_v2 VALUES(p_network,current_codes,clock_timestamp())
 ON CONFLICT(network) DO UPDATE SET codes=EXCLUDED.codes,checked_at=EXCLUDED.checked_at;
 RETURN jsonb_build_object('raised',ARRAY(SELECT unnest(current_codes) EXCEPT SELECT unnest(previous)),
  'resolved',ARRAY(SELECT unnest(previous) EXCEPT SELECT unnest(current_codes)));
END;
$$;

REVOKE ALL ON FUNCTION public.multilevel_preview_ranks_v2(text,boolean,boolean,text,integer),
 public.multilevel_preview_stats_v2(text,text,boolean),public.multilevel_preview_list_wallet_v2(text,text),
 public.multilevel_preview_alarm_v2(text,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_ranks_v2(text,boolean,boolean,text,integer),
 public.multilevel_preview_stats_v2(text,text,boolean),public.multilevel_preview_list_wallet_v2(text,text),
 public.multilevel_preview_alarm_v2(text,text[]) TO service_role;
COMMIT;
