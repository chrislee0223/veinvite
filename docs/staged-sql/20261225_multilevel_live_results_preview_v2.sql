-- Apply after settlement_preview_v2. Preview only. Display only: no amount, claim, seal or transfer reads this.
-- Results of a running round are provisional. Settlement collects its own evidence and replaces them.
BEGIN;
DO $guard$ BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet')
    OR veinvite_multilevel_staging.enabled_v2('mainnet')
    OR to_regclass('veinvite_multilevel_staging.settle_rounds_v2') IS NULL
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END; $guard$;

CREATE TABLE veinvite_multilevel_staging.live_activity_v2(
 network text NOT NULL, round_id bigint NOT NULL,
 wallet text NOT NULL CHECK(wallet ~ '^0x[0-9a-f]{40}$'),
 active boolean NOT NULL, checked timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(network,round_id,wallet),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.pool_windows_v2
);
CREATE INDEX live_activity_wallet_v2 ON veinvite_multilevel_staging.live_activity_v2(network,wallet,round_id) WHERE active;
-- A matching transfer in a block that is not final yet. Removed again if the chain drops it.
CREATE TABLE veinvite_multilevel_staging.payment_seen_v2(
 id uuid PRIMARY KEY REFERENCES veinvite_multilevel_staging.journal_v2,
 height bigint NOT NULL CHECK(height>0), seen timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE veinvite_multilevel_staging.live_activity_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.payment_seen_v2 ENABLE ROW LEVEL SECURITY;

-- Rounds that have started but are not settled. Their results come from the app's own records.
CREATE VIEW veinvite_multilevel_staging.live_rounds_v2 AS
 SELECT w.network,w.round_id,l.first_round,l.activated FROM veinvite_multilevel_staging.pool_windows_v2 w
 JOIN veinvite_multilevel_staging.launch_v2 l ON l.network=w.network AND w.round_id>=l.first_round
 WHERE w.opens<=statement_timestamp() AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.settle_rounds_v2 s
  WHERE s.network=w.network AND s.round_id=w.round_id AND s.promoted IS NOT NULL);
CREATE VIEW veinvite_multilevel_staging.live_joins_v2 AS
 SELECT DISTINCT ON (r.network,lower(i.invitee_wallet)) r.network,r.round_id,r.first_round,
  lower(i.invitee_wallet) AS wallet,lower(i.inviter_wallet) AS inviter,i.id,i.activated_at>=r.activated AS paid_here
 FROM veinvite_multilevel_staging.live_rounds_v2 r
 JOIN public.invitations i ON i.activation_network=r.network AND i.status='COMPLETED' AND i.vote_round_id=r.round_id
 WHERE i.invitee_wallet ~* '^0x[0-9a-f]{40}$' AND i.inviter_wallet ~* '^0x[0-9a-f]{40}$'
  AND i.sybil_status IS DISTINCT FROM 'BLOCKED'
  AND NOT veinvite_multilevel_staging.barred_v2(r.network,lower(i.invitee_wallet))
  AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.members_v2 m
   WHERE m.network=r.network AND m.wallet=lower(i.invitee_wallet) AND m.inviter IS NOT NULL)
 ORDER BY r.network,lower(i.invitee_wallet),r.round_id,i.id;
-- Settled members, then provisional ones. An inviter without a joining record is a root here as well.
CREATE VIEW veinvite_multilevel_staging.member_source_v2 AS
 SELECT m.network,m.wallet,m.inviter,m.first_round,m.blocked,m.legacy_base,m.country,m.chosen_language
 FROM veinvite_multilevel_staging.members_v2 m
 WHERE NOT EXISTS(SELECT FROM veinvite_multilevel_staging.live_joins_v2 j WHERE j.network=m.network AND j.wallet=m.wallet)
 UNION ALL
 SELECT j.network,j.wallet,j.inviter,j.round_id,false,coalesce(m.legacy_base,0),
  CASE WHEN f.country_source IN ('TRUSTED_EDGE','OPERATOR_VERIFIED') AND f.country_code ~ '^[A-Z]{2}$' THEN f.country_code END,
  lower(g.language_code)
 FROM veinvite_multilevel_staging.live_joins_v2 j
 LEFT JOIN veinvite_multilevel_staging.members_v2 m ON m.network=j.network AND m.wallet=j.wallet
 LEFT JOIN public.referral_activation_country_facts f ON f.source_invitation_id=j.id
 LEFT JOIN public.referral_activation_language_facts g ON g.source_invitation_id=j.id
 UNION ALL
 SELECT DISTINCT j.network,j.inviter,NULL::text,j.first_round-1,
  veinvite_multilevel_staging.barred_v2(j.network,j.inviter),0::numeric,NULL::text,NULL::text
 FROM veinvite_multilevel_staging.live_joins_v2 j
 WHERE NOT EXISTS(SELECT FROM veinvite_multilevel_staging.members_v2 m WHERE m.network=j.network AND m.wallet=j.inviter)
  AND NOT EXISTS(SELECT FROM veinvite_multilevel_staging.live_joins_v2 k WHERE k.network=j.network AND k.wallet=j.inviter);

DROP MATERIALIZED VIEW veinvite_multilevel_staging.network_facts_v2;
DROP MATERIALIZED VIEW veinvite_multilevel_staging.member_facts_v2;
DELETE FROM veinvite_multilevel_staging.facts_rounds_v2;
CREATE MATERIALIZED VIEW veinvite_multilevel_staging.member_facts_v2 AS
 WITH activity AS (
  SELECT network,wallet,round_id FROM veinvite_multilevel_staging.verified_round_activity WHERE policy_version='multilevel-v1'
  UNION
  SELECT a.network,a.wallet,a.round_id FROM veinvite_multilevel_staging.live_activity_v2 a
  JOIN veinvite_multilevel_staging.live_rounds_v2 r USING(network,round_id) WHERE a.active
 ), started AS (
  SELECT network,min(round_id) AS round_id FROM veinvite_multilevel_staging.pool_windows_v2 GROUP BY network
 ), counted AS (
  SELECT p.network,p.round_id,m.wallet,bool_or(v.round_id=p.round_id) AS current_active
  FROM veinvite_multilevel_staging.pool_windows_v2 p JOIN started s USING(network)
  JOIN veinvite_multilevel_staging.member_source_v2 m ON m.network=p.network AND m.first_round<=p.round_id
  JOIN activity v ON v.network=p.network AND v.wallet=m.wallet AND v.round_id>m.first_round
   AND v.round_id<=p.round_id AND v.round_id>=s.round_id
  WHERE p.opens<=statement_timestamp() AND p.closes>statement_timestamp()
  GROUP BY p.network,p.round_id,m.wallet
 )
 SELECT p.network,p.round_id,m.wallet,m.inviter,m.first_round,m.blocked,m.legacy_base,
 coalesce(m.country,CASE m.chosen_language WHEN 'ko' THEN 'KR' WHEN 'ja' THEN 'JP'
   WHEN 'tr' THEN 'TR' ELSE 'Unknown' END) AS region,
 NOT m.blocked AND coalesce(a.current_active,false) AS current_active,
 NOT m.blocked AND a.wallet IS NOT NULL AS ever_active
 FROM veinvite_multilevel_staging.pool_windows_v2 p
 JOIN veinvite_multilevel_staging.member_source_v2 m ON m.network=p.network AND m.first_round<=p.round_id
 LEFT JOIN counted a ON a.network=p.network AND a.round_id=p.round_id AND a.wallet=m.wallet
 WHERE p.opens<=statement_timestamp() AND p.closes>statement_timestamp();
CREATE UNIQUE INDEX member_facts_identity_v2 ON veinvite_multilevel_staging.member_facts_v2(network,round_id,wallet);
-- Unchanged. Recreated because it reads the projection above.
CREATE MATERIALIZED VIEW veinvite_multilevel_staging.network_facts_v2 AS
 WITH RECURSIVE paths AS (
   SELECT network,round_id,wallet,inviter AS root,first_round,blocked,current_active,ever_active,
    1 AS depth,ARRAY[wallet,inviter] AS visited
   FROM veinvite_multilevel_staging.member_facts_v2 WHERE inviter IS NOT NULL
   UNION ALL
   SELECT p.network,p.round_id,p.wallet,m.inviter,p.first_round,p.blocked,p.current_active,p.ever_active,
    p.depth+1,p.visited||m.inviter
   FROM paths p JOIN veinvite_multilevel_staging.member_facts_v2 m
    ON m.network=p.network AND m.round_id=p.round_id AND m.wallet=p.root
   WHERE p.depth<5 AND m.inviter IS NOT NULL AND NOT m.inviter=ANY(p.visited)
 )
 SELECT network,round_id,root,depth,count(*) AS total,count(*) FILTER(WHERE blocked) AS blocked,
   count(*) FILTER(WHERE NOT blocked AND first_round<round_id) AS eligible,
   count(*) FILTER(WHERE NOT blocked AND first_round=round_id) AS fresh,
   count(*) FILTER(WHERE current_active) AS active,count(*) FILTER(WHERE ever_active) AS lifetime
 FROM paths GROUP BY network,round_id,root,depth;
CREATE UNIQUE INDEX network_facts_identity_v2 ON veinvite_multilevel_staging.network_facts_v2(network,round_id,root,depth);

-- Members of the running round to look up now. A wallet found active needs no second look.
CREATE FUNCTION public.multilevel_preview_live_due_v2(p_network text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('round',w.round_id,'firstBlock',l.first_block,'wallets',coalesce((
  SELECT jsonb_agg(q.wallet) FROM (SELECT m.wallet FROM veinvite_multilevel_staging.member_source_v2 m
   LEFT JOIN veinvite_multilevel_staging.live_activity_v2 a ON a.network=m.network AND a.round_id=w.round_id AND a.wallet=m.wallet
   WHERE m.network=p_network AND NOT m.blocked AND m.first_round<=w.round_id
    AND (a.wallet IS NULL OR (NOT a.active AND a.checked<statement_timestamp()-interval '1 hour'))
   ORDER BY a.checked NULLS FIRST,m.wallet LIMIT 60) q),'[]'::jsonb))
 FROM veinvite_multilevel_staging.unique_pool_window_v2(p_network,statement_timestamp()) w
 JOIN veinvite_multilevel_staging.launch_v2 l ON l.network=p_network AND w.round_id>=l.first_round
 WHERE veinvite_multilevel_staging.enabled_v2(p_network);
$$;
CREATE FUNCTION public.multilevel_preview_live_result_v2(p_network text,p_round bigint,p_checked text[],p_active text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 IF p_checked IS NULL OR p_active IS NULL OR cardinality(p_checked)>60 OR NOT p_active<@p_checked THEN RAISE EXCEPTION 'INVALID_RESULT'; END IF;
 INSERT INTO veinvite_multilevel_staging.live_activity_v2(network,round_id,wallet,active)
 SELECT DISTINCT p_network,p_round,x,x=ANY(p_active) FROM unnest(p_checked) x
 ON CONFLICT(network,round_id,wallet) DO UPDATE SET checked=EXCLUDED.checked,
  active=veinvite_multilevel_staging.live_activity_v2.active OR EXCLUDED.active;
END;
$$;

-- p_block is NULL when the transfer is no longer on the chain. Only the leaseholder may report.
CREATE FUNCTION public.multilevel_preview_payment_seen_v2(p_network text,p_key text,p_lease uuid,p_tx text,
 p_wallet text,p_amount numeric,p_block bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM 1 FROM veinvite_multilevel_staging.transfer_work_v2 w
 JOIN veinvite_multilevel_staging.transfers_v2 t USING(id) JOIN veinvite_multilevel_staging.journal_v2 j USING(id)
 WHERE w.id=p_key::uuid AND w.network=p_network AND w.lease=p_lease AND w.lane='CHECK'
  AND j.tx=p_tx AND t.wallet=p_wallet AND t.amount=p_amount FOR UPDATE OF w;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_block IS NULL THEN DELETE FROM veinvite_multilevel_staging.payment_seen_v2 WHERE id=p_key::uuid;
 ELSE INSERT INTO veinvite_multilevel_staging.payment_seen_v2(id,height) VALUES(p_key::uuid,p_block)
  ON CONFLICT(id) DO UPDATE SET height=EXCLUDED.height; END IF;
 RETURN true;
END;
$$;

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
    sum((b->>'baseClaimWei')::numeric) FILTER(WHERE b->>'category'='leader') AS leader,
    bool_or(c.confirmed IS NULL) AS pending
  FROM veinvite_multilevel_staging.wallet_claims_v2 c CROSS JOIN LATERAL jsonb_array_elements(c.breakdown) b
  WHERE p_all AND NOT p_country AND c.network=p_network AND (c.confirmed IS NOT NULL OR (c.returned IS NULL AND EXISTS(
    -- The chain already paid it, but the block is not final yet. The same claim is never added twice.
    SELECT FROM veinvite_multilevel_staging.transfers_v2 t JOIN veinvite_multilevel_staging.payment_seen_v2 s USING(id)
    WHERE (t.network,t.round_id,t.wallet,t.leg)=(c.network,c.round_id,c.wallet,'BASE') AND t.amount=c.base))) GROUP BY c.wallet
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
       AND e.category='leader' AND e.recipient_wallet=m.wallet) AS trophy,
    coalesce(p.pending,false) AS pending
   FROM members m LEFT JOIN invites i ON i.root=m.wallet LEFT JOIN payments p USING(wallet)
   WHERE NOT p_country
   UNION ALL
   SELECT region,count(*) FILTER(WHERE inviter IS NOT NULL AND (p_all OR first_round=round_id)),
    count(*) FILTER(WHERE inviter IS NOT NULL AND CASE WHEN p_all THEN ever_active ELSE current_active END),0,0,0,false,false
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
   'activity',activity::text,'leader',leader::text,'pending',pending) END ORDER BY place,id),'[]'::jsonb)) FROM page
 HAVING veinvite_multilevel_staging.facts_ready_v2(p_network,(SELECT round_id FROM window_now));
$$;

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
  WHERE v.network=p_network AND v.round_id=s.round_id AND v.wallet=p_root) OR EXISTS(SELECT FROM veinvite_multilevel_staging.live_activity_v2 v
  WHERE v.network=p_network AND v.round_id=s.round_id AND v.wallet=p_root AND v.active) END)
 FROM stats s GROUP BY s.round_id;
$$;

-- New successes of the running round, for the estimate on the home screen.
CREATE OR REPLACE FUNCTION public.multilevel_preview_pool_v2(p_network text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT (SELECT jsonb_build_object('round',round_id,'state',s.status,
   'pool',CASE WHEN s.status='READY' THEN pool::text END,'closes',closes,'successes',
   (SELECT count(*) FROM veinvite_multilevel_staging.verified_events e WHERE e.network=p_network AND e.round_id=p.round_id
     AND e.event_kind='ONBOARDING' AND (e.evidence->>'leaderOnly') IS DISTINCT FROM 'true')
   +(SELECT count(*) FROM veinvite_multilevel_staging.live_joins_v2 j
     WHERE j.network=p_network AND j.round_id=p.round_id AND j.paid_here))
 FROM veinvite_multilevel_staging.pool_windows_v2 p
 CROSS JOIN LATERAL (SELECT veinvite_multilevel_staging.pool_status_v2(p.network,p.round_id) AS status) s WHERE network=p_network AND opens<=statement_timestamp()
 AND closes>statement_timestamp() AND EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control
 WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY'));
$$;

REVOKE ALL ON veinvite_multilevel_staging.live_activity_v2,veinvite_multilevel_staging.payment_seen_v2,
 veinvite_multilevel_staging.live_rounds_v2,veinvite_multilevel_staging.live_joins_v2,veinvite_multilevel_staging.member_source_v2,
 veinvite_multilevel_staging.member_facts_v2,veinvite_multilevel_staging.network_facts_v2 FROM PUBLIC,anon,authenticated,service_role;
DO $grants$ DECLARE f regprocedure; BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN
  ('multilevel_preview_live_due_v2','multilevel_preview_live_result_v2','multilevel_preview_payment_seen_v2')
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END; $grants$;
COMMIT;
