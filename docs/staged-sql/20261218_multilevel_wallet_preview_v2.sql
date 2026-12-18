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
 SELECT (SELECT jsonb_build_object('round',round_id,'pool',pool::text,'closes',closes)
 FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=p_network AND opens<=statement_timestamp()
 AND closes>statement_timestamp() AND EXISTS(SELECT FROM veinvite_multilevel_staging.policy_control
 WHERE policy_version='multilevel-v1' AND mode='STAGING_ONLY'));
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_visit_v2(text,text,text,text,bigint),
 public.multilevel_preview_pool_v2(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_visit_v2(text,text,text,text,bigint),
 public.multilevel_preview_pool_v2(text) TO service_role;
COMMIT;
