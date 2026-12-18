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
