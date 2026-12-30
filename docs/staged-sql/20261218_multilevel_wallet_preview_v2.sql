-- Isolated preview only. No signer, chain submission or production relations.
BEGIN;
CREATE TABLE veinvite_multilevel_staging.wallet_rounds_v2(
 network text NOT NULL CHECK(network IN ('testnet','testnet-staging')),
 round_id bigint NOT NULL, opens timestamptz NOT NULL, closes timestamptz NOT NULL,
 PRIMARY KEY(network,round_id), CHECK(opens<closes)
);
-- Operator-confirmed synthetic balances only. Lock per wallet and debit on settlement once.
CREATE TABLE veinvite_multilevel_staging.debts_v2(
 network text NOT NULL CHECK(network IN ('testnet','testnet-staging')),
 wallet text NOT NULL CHECK(wallet ~ '^0x[0-9a-f]{40}$'),
 outstanding numeric(78,0) NOT NULL CHECK(outstanding>=0),
 PRIMARY KEY(network,wallet)
);
CREATE TABLE veinvite_multilevel_staging.wallet_claims_v2(
 network text NOT NULL, round_id bigint NOT NULL, wallet text NOT NULL,
 gross numeric(78,0) NOT NULL, deducted numeric(78,0) NOT NULL,
 base numeric(78,0) NOT NULL, held numeric(78,0) NOT NULL,
 breakdown jsonb NOT NULL, requested timestamptz, confirmed timestamptz,
 receipt text UNIQUE, returned timestamptz,
 PRIMARY KEY(network,round_id,wallet),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.wallet_rounds_v2,
 CHECK(gross=deducted+base+held AND least(base,held,deducted)>=0),
 CHECK(returned IS NULL OR requested IS NULL),
 CHECK((confirmed IS NULL)=(receipt IS NULL)),
 CHECK(confirmed IS NULL OR (requested IS NOT NULL AND confirmed>=requested))
);
CREATE TABLE veinvite_multilevel_staging.offers_v2(
 network text NOT NULL,round_id bigint NOT NULL,wallet text NOT NULL,
 category text NOT NULL CHECK(category IN ('onboarding','active','leader')),
 token uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 amount numeric(78,0) NOT NULL CHECK(amount>0),
 state text NOT NULL DEFAULT 'OFFERED' CHECK(state IN ('OFFERED','HOLDING','VERIFIED','RETURNED')),
 post_id text UNIQUE, posted timestamptz,
 PRIMARY KEY(network,round_id,wallet,category),
 FOREIGN KEY(network,round_id,wallet) REFERENCES veinvite_multilevel_staging.wallet_claims_v2
);
ALTER TABLE veinvite_multilevel_staging.wallet_rounds_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.debts_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.wallet_claims_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.offers_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.wallet_rounds_v2,veinvite_multilevel_staging.debts_v2,
 veinvite_multilevel_staging.wallet_claims_v2,veinvite_multilevel_staging.offers_v2 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION veinvite_multilevel_staging.block_mixed_claim_v2() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e record;
BEGIN
 SELECT network,round_id INTO STRICT e FROM veinvite_multilevel_staging.entitlements
 WHERE entitlement_key=NEW.entitlement_key;
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||e.network,0));
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2 WHERE network=e.network AND round_id=e.round_id)
 THEN RAISE EXCEPTION 'WALLET_ROUND_ALREADY_GROUPED'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER block_mixed_claim_v2 BEFORE INSERT ON veinvite_multilevel_staging.claim_legs
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.block_mixed_claim_v2();

-- Private rehearsal entry, called after finality and review with the actual next-round window.
CREATE FUNCTION veinvite_multilevel_staging.open_wallet_round_v2(
 net text,r bigint,start_at timestamptz,end_at timestamptz
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||net,0));
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.round_books b
   JOIN veinvite_multilevel_staging.policy_control c USING(policy_version)
   WHERE b.network=net AND b.round_id=r AND b.lifecycle='SEALED' AND c.mode='STAGING_ONLY'
   AND b.policy_version='multilevel-v1' AND net IN ('testnet','testnet-staging'))
 THEN RAISE EXCEPTION 'UNSEALED_OR_DISABLED'; END IF;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2
    WHERE network=net AND round_id=r AND opens=start_at AND closes=end_at) THEN RETURN; END IF;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2
    WHERE network=net AND (round_id>=r OR closes>start_at))
 OR EXISTS(SELECT FROM veinvite_multilevel_staging.claim_legs l
    JOIN veinvite_multilevel_staging.entitlements e USING(entitlement_key)
    WHERE e.network=net AND e.round_id=r)
 THEN RAISE EXCEPTION 'MIXED_OR_STALE_WALLET_ROUND'; END IF;
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2 VALUES(net,r,start_at,end_at);
 PERFORM 1 FROM veinvite_multilevel_staging.debts_v2 WHERE network=net ORDER BY wallet FOR UPDATE;
 WITH grouped AS (
   SELECT recipient_wallet AS wallet,category,sum(gross_wei) AS amount,
     CASE category WHEN 'onboarding' THEN 1 WHEN 'active' THEN 2 ELSE 3 END AS pos
   FROM veinvite_multilevel_staging.entitlements
   WHERE network=net AND round_id=r AND policy_version='multilevel-v1'
   GROUP BY recipient_wallet,category
 ), totals AS (
   SELECT g.*,sum(amount) OVER(PARTITION BY g.wallet) AS gross,coalesce(d.outstanding,0) AS debt
   FROM grouped g LEFT JOIN veinvite_multilevel_staging.debts_v2 d ON d.wallet=g.wallet AND d.network=net
 ), shares AS (
   SELECT *,least(debt,gross) AS applied,div(amount*least(debt,gross),gross) AS cut,
     mod(amount*least(debt,gross),gross) AS rem FROM totals
 ), rounded AS (
   SELECT *,cut+CASE WHEN row_number() OVER(PARTITION BY wallet ORDER BY rem DESC,pos)
     <=applied-sum(cut) OVER(PARTITION BY wallet) THEN 1 ELSE 0 END AS deduction FROM shares
 ), split AS (
   SELECT *,div(amount-deduction,10) AS x FROM rounded
 )
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown)
 SELECT net,r,wallet,sum(amount),sum(deduction),sum(amount-deduction-x),sum(x),
   jsonb_agg(jsonb_build_object('category',category,'grossWei',amount::text,'offsetWei',deduction::text,
      'baseClaimWei',(amount-deduction-x)::text,'xShareHeldWei',x::text) ORDER BY pos)
 FROM split GROUP BY wallet;
 UPDATE veinvite_multilevel_staging.debts_v2 d SET outstanding=d.outstanding-c.deducted
 FROM veinvite_multilevel_staging.wallet_claims_v2 c
 WHERE c.network=net AND c.round_id=r AND d.network=net AND d.wallet=c.wallet AND c.deducted>0;
END;
$$;

CREATE FUNCTION public.multilevel_preview_request_wallet_v2(p_network text,p_round_id bigint,p_wallet text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c record; received timestamptz:=statement_timestamp();
BEGIN
 SELECT w.*,b.opens,b.closes INTO c FROM veinvite_multilevel_staging.wallet_claims_v2 w
 JOIN veinvite_multilevel_staging.wallet_rounds_v2 b USING(network,round_id)
 WHERE w.network=p_network AND w.round_id=p_round_id AND w.wallet=p_wallet AND w.base>0
 AND EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY')
 FOR UPDATE OF w;
 IF NOT FOUND OR c.returned IS NOT NULL THEN RETURN 'UNAVAILABLE'; END IF;
 IF c.requested IS NOT NULL THEN RETURN 'ALREADY_RECORDED'; END IF;
 IF received<c.opens OR received>=c.closes THEN RETURN 'UNAVAILABLE'; END IF;
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET requested=received
 WHERE network=p_network AND round_id=p_round_id AND wallet=p_wallet;
 RETURN 'RESERVED';
END;
$$;

CREATE FUNCTION veinvite_multilevel_staging.confirm_wallet_v2(net text,r bigint,who text,proof text,paid timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE c record;
BEGIN
 SELECT * INTO STRICT c FROM veinvite_multilevel_staging.wallet_claims_v2
 WHERE network=net AND round_id=r AND wallet=who AND requested IS NOT NULL FOR UPDATE;
 IF proof IS NULL OR length(proof)<1 OR paid IS NULL OR paid>clock_timestamp() OR paid<c.requested
 THEN RAISE EXCEPTION 'INVALID_RECEIPT'; END IF;
 IF c.receipt IS NOT NULL THEN
   IF c.receipt=proof AND c.confirmed=paid THEN RETURN; END IF;
   RAISE EXCEPTION 'CONFLICTING_RECEIPT';
 END IF;
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 SET confirmed=paid,receipt=proof
 WHERE network=net AND round_id=r AND wallet=who;
 INSERT INTO veinvite_multilevel_staging.offers_v2(network,round_id,wallet,category,amount)
 SELECT net,r,who,item->>'category',(item->>'xShareHeldWei')::numeric
 FROM jsonb_array_elements(c.breakdown) item WHERE (item->>'xShareHeldWei')::numeric>0;
END;
$$;

CREATE FUNCTION veinvite_multilevel_staging.close_wallet_round_v2(net text,r bigint)
RETURNS numeric LANGUAGE sql SET search_path=pg_catalog AS $$
 WITH closed AS (
 UPDATE veinvite_multilevel_staging.wallet_claims_v2 c SET returned=statement_timestamp()
 FROM veinvite_multilevel_staging.wallet_rounds_v2 b WHERE c.network=net AND c.round_id=r
 AND b.network=net AND b.round_id=r AND b.closes<=statement_timestamp()
 AND c.requested IS NULL AND c.returned IS NULL AND c.base>0 RETURNING c.base+c.held AS amount
 ) SELECT coalesce(sum(amount),0) FROM closed;
$$;

CREATE FUNCTION public.multilevel_preview_list_wallet_v2(p_network text,p_wallet text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'round',c.round_id,'base',c.base::text,'breakdown',c.breakdown,
  'state',CASE WHEN confirmed IS NOT NULL THEN 'CONFIRMED' WHEN requested IS NOT NULL THEN 'RESERVED' ELSE 'OPEN' END,
  'offers',coalesce((SELECT jsonb_agg(jsonb_build_object('category',o.category,'token',o.token,
   'amount',o.amount::text,'state',o.state,'deadline',c.confirmed+interval '24 hours',
   'checkAt',o.posted+interval '24 hours') ORDER BY CASE o.category WHEN 'onboarding' THEN 1 WHEN 'active' THEN 2 ELSE 3 END)
   FROM veinvite_multilevel_staging.offers_v2 o WHERE o.network=c.network AND o.round_id=c.round_id
     AND o.wallet=c.wallet AND o.state IN ('OFFERED','HOLDING')),'[]'::jsonb)
 ) ORDER BY c.round_id DESC),'[]'::jsonb)
 FROM veinvite_multilevel_staging.wallet_claims_v2 c
 JOIN veinvite_multilevel_staging.wallet_rounds_v2 b USING(network,round_id)
 WHERE c.network=p_network AND c.wallet=p_wallet AND c.base>0 AND c.returned IS NULL
 AND b.opens<=statement_timestamp() AND (b.closes>statement_timestamp() OR
  (c.requested IS NOT NULL AND c.confirmed IS NULL) OR EXISTS(
   SELECT FROM veinvite_multilevel_staging.offers_v2 o WHERE o.network=c.network AND o.round_id=c.round_id
    AND o.wallet=c.wallet AND o.state IN ('OFFERED','HOLDING')))
 AND EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY');
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.open_wallet_round_v2(text,bigint,timestamptz,timestamptz),
 veinvite_multilevel_staging.close_wallet_round_v2(text,bigint),
 veinvite_multilevel_staging.confirm_wallet_v2(text,bigint,text,text,timestamptz),
 veinvite_multilevel_staging.block_mixed_claim_v2() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.multilevel_preview_request_wallet_v2(text,bigint,text),
 public.multilevel_preview_list_wallet_v2(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_request_wallet_v2(text,bigint,text),
 public.multilevel_preview_list_wallet_v2(text,text) TO service_role;
COMMIT;

BEGIN;
-- Only trusted server observations. A timeout or missing response never proves deletion.
CREATE FUNCTION public.multilevel_preview_observe_v2(p_network text,p_wallet text,p_token uuid,
 p_post text,p_created timestamptz,p_valid boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o record; t timestamptz:=statement_timestamp(); next_state text;
BEGIN
 SELECT a.*,c.confirmed INTO o FROM veinvite_multilevel_staging.offers_v2 a
 JOIN veinvite_multilevel_staging.wallet_claims_v2 c USING(network,round_id,wallet)
 WHERE a.network=p_network AND a.wallet=p_wallet AND a.token=p_token
 AND EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY')
 FOR UPDATE OF a;
 IF NOT FOUND OR p_post IS NULL OR p_post !~ '^[0-9]{1,32}$' OR p_created IS NULL OR p_valid IS NULL
   OR p_created<o.confirmed OR p_created>o.confirmed+interval '24 hours' OR p_created>t
 THEN RETURN 'UNAVAILABLE'; END IF;
 IF o.post_id IS NOT NULL AND (p_post<>o.post_id OR p_created<>o.posted) THEN RETURN 'INVALID_POST'; END IF;
 IF o.state IN ('VERIFIED','RETURNED') THEN RETURN o.state; END IF;
 IF NOT p_valid THEN
   IF o.state='OFFERED' THEN RETURN 'INVALID_POST'; END IF;
   IF t>=p_created+interval '24 hours' THEN RETURN 'RETRY'; END IF;
   next_state:='RETURNED';
 ELSE
   next_state:=CASE WHEN t>=p_created+interval '24 hours' THEN 'VERIFIED' ELSE 'HOLDING' END;
 END IF;
 UPDATE veinvite_multilevel_staging.offers_v2 SET post_id=p_post,posted=p_created,state=next_state
 WHERE token=p_token;
 RETURN next_state;
EXCEPTION WHEN unique_violation THEN RETURN 'INVALID_POST';
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_observe_v2(text,text,uuid,text,timestamptz,boolean)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_observe_v2(text,text,uuid,text,timestamptz,boolean)
 TO service_role;
COMMIT;

-- Private testnet-only participation projection. A trusted round source supplies the
-- current window and the participant share, never the wallet balance.
BEGIN;
CREATE TABLE veinvite_multilevel_staging.pool_windows_v2(
 network text NOT NULL CHECK(network IN ('testnet','testnet-staging')),
 round_id bigint NOT NULL CHECK(round_id>0), opens timestamptz NOT NULL, closes timestamptz NOT NULL,
 pool numeric(78,0) NOT NULL CHECK(pool>=0), PRIMARY KEY(network,round_id), CHECK(opens<closes)
);
CREATE TABLE veinvite_multilevel_staging.visitors_v2(
 network text NOT NULL CHECK(network IN ('testnet','testnet-staging')),
 wallet text NOT NULL CHECK(wallet ~ '^0x[0-9a-f]{40}$'), last_round bigint NOT NULL,
 joined boolean NOT NULL DEFAULT false, PRIMARY KEY(network,wallet)
);
CREATE TABLE veinvite_multilevel_staging.demand_v2(
 network text NOT NULL, visitor text NOT NULL, inviter text NOT NULL CHECK(inviter ~ '^0x[0-9a-f]{40}$'),
 PRIMARY KEY(network,visitor,inviter), CHECK(visitor<>inviter),
 FOREIGN KEY(network,visitor) REFERENCES veinvite_multilevel_staging.visitors_v2(network,wallet)
);
CREATE INDEX demand_by_inviter_v2 ON veinvite_multilevel_staging.demand_v2(network,inviter);
ALTER TABLE veinvite_multilevel_staging.pool_windows_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.visitors_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.demand_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.pool_windows_v2,veinvite_multilevel_staging.visitors_v2,
 veinvite_multilevel_staging.demand_v2 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.multilevel_preview_visit_v2(p_network text,p_wallet text,
 p_action text,p_inviter text,p_round_id bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r bigint; v record; number_waiting bigint;
BEGIN
 SELECT round_id INTO STRICT r FROM veinvite_multilevel_staging.pool_windows_v2
 WHERE network=p_network AND opens<=statement_timestamp() AND closes>statement_timestamp()
 AND EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY');
 IF p_action IS NULL OR p_action NOT IN ('VISIT','FULL','JOINED') OR
   (p_action='FULL' AND (p_round_id IS DISTINCT FROM r OR p_inviter IS NULL OR p_inviter=p_wallet))
 THEN RAISE EXCEPTION 'INVALID_VISIT'; END IF;
 INSERT INTO veinvite_multilevel_staging.visitors_v2(network,wallet,last_round)
 VALUES(p_network,p_wallet,r) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT v FROM veinvite_multilevel_staging.visitors_v2
 WHERE network=p_network AND wallet=p_wallet FOR UPDATE;
 IF v.last_round>r THEN RAISE EXCEPTION 'STALE_ROUND'; END IF;
 IF v.last_round<r-1 OR p_action='JOINED' THEN
   DELETE FROM veinvite_multilevel_staging.demand_v2 WHERE network=p_network AND visitor=p_wallet;
 END IF;
 IF v.last_round<>r OR (p_action='JOINED' AND NOT v.joined) THEN
   UPDATE veinvite_multilevel_staging.visitors_v2 SET last_round=r,joined=(joined OR p_action='JOINED')
   WHERE network=p_network AND wallet=p_wallet;
 END IF;
 IF p_action='FULL' AND NOT v.joined THEN
   INSERT INTO veinvite_multilevel_staging.demand_v2 VALUES(p_network,p_wallet,p_inviter) ON CONFLICT DO NOTHING;
 END IF;
 SELECT count(*) INTO number_waiting FROM veinvite_multilevel_staging.demand_v2 d
 JOIN veinvite_multilevel_staging.visitors_v2 u ON u.network=d.network AND u.wallet=d.visitor
 WHERE d.network=p_network AND d.inviter=p_wallet AND NOT u.joined AND u.last_round>=r-1;
 RETURN number_waiting;
END;
$$;
CREATE FUNCTION public.multilevel_preview_pool_v2(p_network text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT (SELECT jsonb_build_object('round',round_id,'pool',pool::text,'closes',closes,'successes',(SELECT count(*) FROM veinvite_multilevel_staging.verified_events e WHERE e.network=p_network AND e.round_id=p.round_id AND e.event_kind='ONBOARDING' AND (e.evidence->>'leaderOnly') IS DISTINCT FROM 'true'))
 FROM veinvite_multilevel_staging.pool_windows_v2 p WHERE network=p_network AND opens<=statement_timestamp()
 AND closes>statement_timestamp() AND EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control
 WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY'));
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_visit_v2(text,text,text,text,bigint),
 public.multilevel_preview_pool_v2(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_visit_v2(text,text,text,text,bigint),
 public.multilevel_preview_pool_v2(text) TO service_role;
COMMIT;

-- Synthetic or reviewed import only. Never take network edges or countries from claim requests.
BEGIN;
CREATE TABLE veinvite_multilevel_staging.members_v2 (
 network text NOT NULL CHECK(network IN ('testnet','testnet-staging')),
 wallet text NOT NULL CHECK(wallet ~ '^0x[0-9a-f]{40}$'),
 inviter text CHECK(inviter ~ '^0x[0-9a-f]{40}$' AND inviter<>wallet),
 first_round bigint NOT NULL CHECK(first_round>0), blocked boolean NOT NULL DEFAULT false,
 country text CHECK(country ~ '^[A-Z]{2}$'), chosen_language text,
 legacy_base numeric(78,0) NOT NULL DEFAULT 0 CHECK(legacy_base>=0),
 PRIMARY KEY(network,wallet)
);
ALTER TABLE veinvite_multilevel_staging.members_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.members_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION veinvite_multilevel_staging.freeze_country_v2() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.country IS NOT NULL THEN NEW.country:=OLD.country; END IF;
 RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION veinvite_multilevel_staging.freeze_country_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER keep_first_country BEFORE UPDATE ON veinvite_multilevel_staging.members_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.freeze_country_v2();

-- Refresh these projections together in one transaction after a complete reviewed input change.
CREATE MATERIALIZED VIEW veinvite_multilevel_staging.member_facts_v2 AS
 SELECT p.network,p.round_id,m.wallet,m.inviter,m.first_round,m.blocked,m.legacy_base,
 coalesce(m.country,CASE m.chosen_language WHEN 'ko' THEN 'KR' WHEN 'ja' THEN 'JP'
   WHEN 'tr' THEN 'TR' ELSE 'Unknown' END) AS region,
 NOT m.blocked AND coalesce(a.current_active,false) AS current_active,
 NOT m.blocked AND a.ever_active AS ever_active
 FROM veinvite_multilevel_staging.pool_windows_v2 p
 JOIN veinvite_multilevel_staging.members_v2 m ON m.network=p.network AND m.first_round<=p.round_id
 CROSS JOIN LATERAL (
   SELECT bool_or(v.round_id=p.round_id) AS current_active,count(*)>0 AS ever_active
   FROM veinvite_multilevel_staging.verified_round_activity v
   WHERE v.network=p.network AND v.wallet=m.wallet AND v.round_id>m.first_round
    AND v.round_id<=p.round_id AND v.policy_version='multilevel-v1'
    AND v.round_id>=(SELECT min(round_id) FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=p.network)
 ) a WHERE p.opens<=statement_timestamp() AND p.closes>statement_timestamp();
CREATE UNIQUE INDEX member_facts_identity_v2 ON veinvite_multilevel_staging.member_facts_v2(network,round_id,wallet);
CREATE INDEX activity_lookup_v2 ON veinvite_multilevel_staging.verified_round_activity(network,wallet,round_id);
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
REVOKE ALL ON veinvite_multilevel_staging.network_facts_v2,veinvite_multilevel_staging.member_facts_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION veinvite_multilevel_staging.refresh_facts_v2() RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 REFRESH MATERIALIZED VIEW veinvite_multilevel_staging.member_facts_v2;
 REFRESH MATERIALIZED VIEW veinvite_multilevel_staging.network_facts_v2;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.refresh_facts_v2() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.multilevel_preview_stats_v2(p_network text,p_root text,p_self boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH current_pool AS (
   SELECT round_id,pool,closes FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=p_network
    AND opens<=statement_timestamp() AND closes>statement_timestamp()
 ), stats AS (
   SELECT p.round_id,d.depth,coalesce(f.total,0) AS total,coalesce(f.blocked,0) AS blocked,
   coalesce(f.active,0) AS active,coalesce(f.eligible,0) AS eligible,
   div(div(p.pool*30,100),greatest(1,(SELECT count(*) FROM veinvite_multilevel_staging.member_facts_v2 a
    WHERE a.network=p_network AND a.round_id=p.round_id AND a.current_active AND a.inviter IS NOT NULL))) AS unit
   FROM current_pool p CROSS JOIN generate_series(1,5) d(depth)
   LEFT JOIN veinvite_multilevel_staging.network_facts_v2 f ON f.network=p_network
    AND f.round_id=p.round_id AND f.root=p_root AND f.depth=d.depth
   WHERE EXISTS(SELECT FROM veinvite_multilevel_staging.member_facts_v2 m
     WHERE m.network=p_network AND m.round_id=p.round_id AND m.wallet=p_root AND NOT m.blocked)
 )
 SELECT jsonb_build_object('round',s.round_id,'closes',(SELECT closes FROM current_pool),'levels',jsonb_agg(jsonb_build_object(
   'depth',depth,'total',total,'blocked',blocked,'eligible',eligible,'active',active,
   'estimate',CASE WHEN p_self THEN (active*div(unit*(ARRAY[70,15,8,5,2])[depth],100))::text END
 ) ORDER BY depth),'qualified',CASE WHEN p_self THEN EXISTS(SELECT FROM veinvite_multilevel_staging.verified_round_activity v
  WHERE v.network=p_network AND v.round_id=s.round_id AND v.wallet=p_root) END)
 FROM stats s GROUP BY s.round_id;
$$;

CREATE FUNCTION public.multilevel_preview_ranks_v2(p_network text,p_country boolean,p_all boolean,p_sort text,p_page integer)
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
   'activity',activity::text,'leader',leader::text) END ORDER BY place,id),'[]'::jsonb)) FROM page;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_stats_v2(text,text,boolean),
 public.multilevel_preview_ranks_v2(text,boolean,boolean,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_stats_v2(text,text,boolean),
 public.multilevel_preview_ranks_v2(text,boolean,boolean,text,integer) TO service_role;
COMMIT;
