-- Apply only to the private testnet rehearsal database.
BEGIN;
CREATE TABLE veinvite_multilevel_staging.transfer_journal (
  claim_leg_key text PRIMARY KEY REFERENCES veinvite_multilevel_staging.claim_legs,
  tx_id text NOT NULL UNIQUE CHECK (tx_id ~ '^0x[0-9a-f]{64}$'),
  raw_tx text NOT NULL CHECK (raw_tx ~ '^0x([0-9a-f]{2})+$' AND length(raw_tx)<=32768),
  operator_wallet text NOT NULL CHECK (operator_wallet ~ '^0x[0-9a-f]{40}$'),
  manifest_hash text NOT NULL CHECK (manifest_hash ~ '^[0-9a-f]{64}$'),
  checkpoint bigint NOT NULL CHECK (checkpoint>0)
);
ALTER TABLE veinvite_multilevel_staging.transfer_journal ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable_journal BEFORE UPDATE OR DELETE ON veinvite_multilevel_staging.transfer_journal
FOR EACH ROW EXECUTE FUNCTION veinvite_multilevel_staging.forbid_money_history_mutation_v1();

CREATE FUNCTION public.multilevel_preview_next_transfer_v1(p_network text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('key',c.claim_leg_key,'wallet',e.recipient_wallet,'component',c.component,
    'round',e.round_id,'amount',c.amount_wei::text,'created',c.created_at,'state',c.state,
    'outstanding',(
      SELECT coalesce(sum(due.gross_wei-coalesce(paid.amount,0)-coalesce(released.amount_wei,0)),0)::text
      FROM veinvite_multilevel_staging.entitlements due
      JOIN veinvite_multilevel_staging.round_books book USING(network,policy_version,round_id)
      LEFT JOIN (
        SELECT entitlement_key,sum(amount_wei) AS amount
        FROM veinvite_multilevel_staging.claim_legs WHERE state='CONFIRMED' GROUP BY entitlement_key
      ) paid USING(entitlement_key)
      LEFT JOIN veinvite_multilevel_staging.return_ledger released
        ON released.source_entitlement_key=due.entitlement_key AND released.reason='X_EXPIRED'
      WHERE due.network=p_network AND book.lifecycle='SEALED'
    ),
    'tx',j.tx_id,'raw',j.raw_tx,'operator',j.operator_wallet,'hash',j.manifest_hash,'checkpoint',j.checkpoint)
  FROM veinvite_multilevel_staging.claim_legs c
  JOIN veinvite_multilevel_staging.entitlements e USING(entitlement_key)
  JOIN veinvite_multilevel_staging.round_books b USING(network,policy_version,round_id)
  LEFT JOIN veinvite_multilevel_staging.transfer_journal j USING(claim_leg_key)
  WHERE e.network=p_network AND e.policy_version='multilevel-v1' AND b.lifecycle='SEALED'
    AND c.state IN ('READY','SUBMITTED')
  ORDER BY (c.state='SUBMITTED') DESC,c.created_at,c.claim_leg_key LIMIT 1;
$$;

-- Concurrent preparers can sign locally, but only the winning signed bytes can
-- be recovered for broadcast. Never replace a stalled/expired transaction.
CREATE FUNCTION public.multilevel_preview_journal_transfer_v1(
  p_network text,p_key text,p_tx text,p_raw text,p_operator text,p_hash text,p_checkpoint bigint
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE leg veinvite_multilevel_staging.claim_legs;
BEGIN
  SELECT c.* INTO STRICT leg FROM veinvite_multilevel_staging.claim_legs c
    JOIN veinvite_multilevel_staging.entitlements e USING(entitlement_key)
    WHERE c.claim_leg_key=p_key AND e.network=p_network FOR UPDATE OF c;
  IF leg.state IN ('SUBMITTED','CONFIRMED') THEN RETURN 'ALREADY_JOURNALED'; END IF;
  IF leg.state<>'READY' THEN RAISE EXCEPTION 'CLAIM_NOT_READY'; END IF;
  INSERT INTO veinvite_multilevel_staging.transfer_journal
    (claim_leg_key,tx_id,raw_tx,operator_wallet,manifest_hash,checkpoint)
    VALUES(p_key,p_tx,p_raw,p_operator,p_hash,p_checkpoint);
  UPDATE veinvite_multilevel_staging.claim_legs SET state='SUBMITTED',tx_id=p_tx WHERE claim_leg_key=p_key;
  RETURN 'JOURNALED';
END;
$$;

-- Called by the private worker after full finalized-chain receipt verification.
CREATE FUNCTION public.multilevel_preview_confirm_transfer_v1(
  p_network text,p_key text,p_tx text,p_operator text,p_wallet text,p_amount text,
  p_hash text,p_block bigint,p_finalized bigint,p_timestamp bigint
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item record; confirmed timestamptz;
BEGIN
  SELECT c.*,j.operator_wallet,j.checkpoint,j.manifest_hash,e.recipient_wallet,e.x_share_wei
  INTO STRICT item FROM veinvite_multilevel_staging.claim_legs c
    JOIN veinvite_multilevel_staging.transfer_journal j USING(claim_leg_key)
    JOIN veinvite_multilevel_staging.entitlements e USING(entitlement_key)
    WHERE c.claim_leg_key=p_key AND e.network=p_network FOR UPDATE OF c;
  confirmed:=to_timestamp(p_timestamp);
  IF item.tx_id IS DISTINCT FROM p_tx OR item.operator_wallet IS DISTINCT FROM p_operator OR
     item.recipient_wallet IS DISTINCT FROM p_wallet OR item.amount_wei::text IS DISTINCT FROM p_amount OR
     item.manifest_hash IS DISTINCT FROM p_hash OR p_block IS NULL OR p_block<=item.checkpoint OR
     p_finalized IS NULL OR p_finalized<p_block OR confirmed IS NULL OR
     confirmed<date_trunc('second',item.created_at) OR confirmed>clock_timestamp()+interval '1 minute'
  THEN RAISE EXCEPTION 'FINALIZED_RECEIPT_MISMATCH'; END IF;
  IF item.state='CONFIRMED' AND item.confirmed_block=p_block AND item.confirmed_at=confirmed
    THEN RETURN 'ALREADY_CONFIRMED'; END IF;
  IF item.state<>'SUBMITTED' THEN RAISE EXCEPTION 'CLAIM_NOT_SUBMITTED'; END IF;
  UPDATE veinvite_multilevel_staging.claim_legs SET state='CONFIRMED',confirmed_at=confirmed,
    confirmed_block=p_block WHERE claim_leg_key=p_key;
  IF item.component='BASE' AND item.x_share_wei>0 THEN
    INSERT INTO veinvite_multilevel_staging.x_share_proofs(entitlement_key,claimed_base_at,post_deadline_at)
    VALUES(item.entitlement_key,confirmed,confirmed+interval '24 hours');
  END IF;
  RETURN 'CONFIRMED';
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_next_transfer_v1(text),
  public.multilevel_preview_journal_transfer_v1(text,text,text,text,text,text,bigint),
  public.multilevel_preview_confirm_transfer_v1(text,text,text,text,text,text,text,bigint,bigint,bigint)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_next_transfer_v1(text),
  public.multilevel_preview_journal_transfer_v1(text,text,text,text,text,text,bigint),
  public.multilevel_preview_confirm_transfer_v1(text,text,text,text,text,text,text,bigint,bigint,bigint)
  TO service_role;
COMMIT;
