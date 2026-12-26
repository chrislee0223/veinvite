-- Apply after pool_status_preview_v2. No signer, transfers or new scheduling authority.
BEGIN;
DO $guard$ BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet')
    OR veinvite_multilevel_staging.enabled_v2('mainnet')
    OR to_regclass('veinvite_multilevel_staging.pool_checks_v2') IS NULL
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END; $guard$;

-- A previously approved claim window has its own end. Missing inputs for the next
-- allocation must not undo expiry. Only fund_v2 may spend a recorded refund.
CREATE INDEX unrequested_wallet_expiry_v2 ON veinvite_multilevel_staging.wallet_claims_v2(network,round_id)
 WHERE requested IS NULL AND returned IS NULL AND base>0;

CREATE FUNCTION veinvite_multilevel_staging.expire_due_wallet_claims_v2(net text)
RETURNS numeric LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE old_round bigint; released numeric:=0;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(net) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||net,0));
 FOR old_round IN
  SELECT b.round_id FROM veinvite_multilevel_staging.wallet_rounds_v2 b
  WHERE b.network=net AND b.closes<=statement_timestamp()
    AND EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_claims_v2 c
      WHERE c.network=b.network AND c.round_id=b.round_id
        AND c.requested IS NULL AND c.returned IS NULL AND c.base>0)
  ORDER BY b.round_id
 LOOP
  -- The conditional UPDATE rechecks requested/returned after any row-lock wait.
  released:=released+veinvite_multilevel_staging.close_wallet_round_v2(net,old_round);
 END LOOP;
 RETURN released;
END;
$$;

-- No implicit window selection when the supplied boundaries have a gap or overlap.
CREATE FUNCTION veinvite_multilevel_staging.unique_pool_window_v2(net text,at_time timestamptz)
RETURNS TABLE(round_id bigint,opens timestamptz,closes timestamptz)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT max(p.round_id),max(p.opens),max(p.closes)
 FROM veinvite_multilevel_staging.pool_windows_v2 p
 WHERE p.network=net AND p.opens<=at_time AND p.closes>at_time
 HAVING count(*)=1;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.expire_due_wallet_claims_v2(text),
 veinvite_multilevel_staging.unique_pool_window_v2(text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.multilevel_preview_tick_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w record; released numeric;
BEGIN
 released:=veinvite_multilevel_staging.expire_due_wallet_claims_v2(p_network);
 SELECT * INTO w FROM veinvite_multilevel_staging.unique_pool_window_v2(p_network,statement_timestamp());
 IF NOT FOUND OR w.closes<=clock_timestamp() THEN
  RETURN jsonb_build_object('state','WINDOW_REQUIRED','returned',released::text);
 END IF;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.round_books WHERE network=p_network
  AND policy_version='multilevel-v1' AND round_id=w.round_id-1 AND lifecycle='SEALED')
 THEN RETURN jsonb_build_object('state','WAITING_FOR_SEAL','returned',released::text); END IF;
 PERFORM veinvite_multilevel_staging.open_wallet_round_v2(p_network,w.round_id-1,w.opens,w.closes);
 RETURN jsonb_build_object('state','OPEN','round',w.round_id-1,'returned',released::text,
    'funding',veinvite_multilevel_staging.fund_v2(p_network,w.round_id));
END;
$$;

-- The existing funding watcher also runs at rollover while no fresh deposit exists.
CREATE OR REPLACE FUNCTION public.multilevel_preview_take_pool_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t timestamptz; w record; ticket uuid:=gen_random_uuid();
BEGIN
 PERFORM veinvite_multilevel_staging.expire_due_wallet_claims_v2(p_network);
 t:=clock_timestamp();
 -- Expiry and window selection must use the same cutoff. If we waited past
 -- the deadline, the next scan must process that deadline before taking a lease.
 SELECT * INTO w FROM veinvite_multilevel_staging.unique_pool_window_v2(p_network,statement_timestamp());
 IF NOT FOUND OR w.closes<=t THEN RETURN jsonb_build_object('phase','WINDOW_REQUIRED'); END IF;
 IF veinvite_multilevel_staging.pool_status_v2(p_network,w.round_id)='READY'
 THEN RETURN jsonb_build_object('phase','READY','round',w.round_id,'closes',w.closes); END IF;
 INSERT INTO veinvite_multilevel_staging.pool_checks_v2 AS q(network,round_id,lease,lease_until)
 VALUES(p_network,w.round_id,ticket,t+interval '55 seconds')
 ON CONFLICT(network,round_id) DO UPDATE SET lease=excluded.lease,lease_until=excluded.lease_until
 WHERE (q.lease IS NULL OR q.lease_until<=t) AND (q.checked IS NULL OR q.checked<=t-interval '12 seconds');
 IF NOT FOUND THEN RETURN jsonb_build_object('phase','BUSY'); END IF;
 RETURN jsonb_build_object('phase','SCAN','round',w.round_id,'lease',ticket,'opens',w.opens,'closes',w.closes);
END;
$$;

-- Continue reporting payment and expiry diagnostics during missing or overlapping windows.
CREATE OR REPLACE FUNCTION public.multilevel_preview_health_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t timestamptz:=statement_timestamp(); w record;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 SELECT * INTO w FROM veinvite_multilevel_staging.unique_pool_window_v2(p_network,t);
 RETURN jsonb_build_object(
  'funded',EXISTS(SELECT FROM veinvite_multilevel_staging.funded_v2 WHERE network=p_network AND round_id=w.round_id),
  'opened',EXISTS(SELECT FROM veinvite_multilevel_staging.wallet_rounds_v2 WHERE network=p_network
   AND round_id=w.round_id-1 AND opens=w.opens AND closes=w.closes),
  'stalePayments',(SELECT count(*) FROM veinvite_multilevel_staging.transfers_v2 q
    LEFT JOIN veinvite_multilevel_staging.receipts_v2 r USING(id)
    WHERE q.network=p_network AND r.id IS NULL AND q.created<=t-interval '15 minutes'),
  'staleShares',(SELECT count(*) FROM veinvite_multilevel_staging.offers_v2 o
    JOIN veinvite_multilevel_staging.wallet_claims_v2 c USING(network,round_id,wallet)
    WHERE o.network=p_network AND ((o.state='OFFERED' AND c.confirmed<=t-interval '24 hours')
     OR (o.state='HOLDING' AND o.posted<=t-interval '25 hours'))),
  'expiredClaims',(SELECT count(*) FROM veinvite_multilevel_staging.wallet_claims_v2 c
    JOIN veinvite_multilevel_staging.wallet_rounds_v2 b USING(network,round_id)
    WHERE c.network=p_network AND b.closes<=t AND c.requested IS NULL AND c.returned IS NULL AND c.base>0)
 );
END;
$$;

REVOKE ALL ON FUNCTION public.multilevel_preview_tick_v2(text),public.multilevel_preview_take_pool_v2(text),
 public.multilevel_preview_health_v2(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_tick_v2(text),public.multilevel_preview_take_pool_v2(text),
 public.multilevel_preview_health_v2(text) TO service_role;
COMMIT;
