-- Private preview only. Only the server can provide OAuth-bound X API observations.
BEGIN;
CREATE FUNCTION public.multilevel_preview_x_connect_v1(p_network text,p_wallet text,p_token uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('recipient_wallet',e.recipient_wallet,'policy_version',e.policy_version,
    'post_deadline_at',x.post_deadline_at)
  FROM veinvite_multilevel_staging.x_share_proofs x
  JOIN veinvite_multilevel_staging.entitlements e USING(entitlement_key)
  WHERE p_network IN ('testnet','testnet-staging') AND e.network=p_network
    AND e.policy_version='multilevel-v1' AND e.recipient_wallet=p_wallet AND x.share_token=p_token
    AND x.verification_state='OFFERED' AND x.post_deadline_at>now();
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_x_connect_v1(text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_x_connect_v1(text,text,uuid) TO service_role;

CREATE FUNCTION public.multilevel_preview_x_offer_v1(p_network text,p_wallet text,p_key text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('token',x.share_token,'post',x.x_post_id,'state',x.verification_state,
    'due',x.verify_after_at<=now(),'expired',x.post_deadline_at<now())
  FROM veinvite_multilevel_staging.x_share_proofs x
  JOIN veinvite_multilevel_staging.entitlements e USING(entitlement_key)
  WHERE e.network=p_network AND p_network IN ('testnet','testnet-staging')
    AND e.policy_version='multilevel-v1' AND e.recipient_wallet=p_wallet AND e.entitlement_key=p_key;
$$;

CREATE FUNCTION public.multilevel_preview_record_x_v1(
  p_network text,p_wallet text,p_key text,p_token uuid,p_post text,p_author text,p_created timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  offer record;
  observed timestamptz;
BEGIN
  SELECT x.*,e.x_share_wei INTO offer
    FROM veinvite_multilevel_staging.x_share_proofs x
    JOIN veinvite_multilevel_staging.entitlements e USING(entitlement_key)
    WHERE e.network=p_network AND p_network IN ('testnet','testnet-staging')
      AND e.policy_version='multilevel-v1' AND e.recipient_wallet=p_wallet
      AND e.entitlement_key=p_key AND x.share_token=p_token FOR UPDATE OF x;
  IF NOT FOUND THEN RETURN 'UNAVAILABLE'; END IF;
  observed:=clock_timestamp();
  IF p_post IS NULL OR p_author IS NULL OR p_created IS NULL OR
     p_post !~ '^[1-9][0-9]{0,31}$' OR p_author !~ '^[1-9][0-9]{0,31}$' OR
     p_created<offer.claimed_base_at OR p_created>offer.post_deadline_at OR p_created>observed
    THEN RETURN 'INVALID_POST'; END IF;
  IF offer.verification_state='OFFERED' THEN
    IF observed>offer.post_deadline_at THEN RETURN 'EXPIRED'; END IF;
    UPDATE veinvite_multilevel_staging.x_share_proofs
      SET x_post_id=p_post,x_author_id=p_author,x_post_created_at=p_created,
          verify_after_at=p_created+interval '24 hours',verification_state='HOLDING',updated_at=observed
      WHERE entitlement_key=p_key;
    RETURN 'HOLDING';
  END IF;
  IF (offer.x_post_id,offer.x_author_id,offer.x_post_created_at)
     IS DISTINCT FROM (p_post,p_author,p_created) THEN RETURN 'INVALID_POST'; END IF;
  IF offer.verification_state='VERIFIED' THEN RETURN 'ALREADY_RECORDED'; END IF;
  IF offer.verification_state<>'HOLDING' THEN RETURN 'UNAVAILABLE'; END IF;
  IF observed<offer.verify_after_at THEN RETURN 'HOLDING'; END IF;
  UPDATE veinvite_multilevel_staging.x_share_proofs
    SET verification_state='VERIFIED',verified_at=observed,updated_at=observed,
        verification_ref='x:'||p_author||':'||p_post
    WHERE entitlement_key=p_key;
  INSERT INTO veinvite_multilevel_staging.claim_legs
    (claim_leg_key,entitlement_key,component,state,amount_wei)
    VALUES('x:'||p_key,p_key,'X','READY',offer.x_share_wei);
  RETURN 'RESERVED';
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_x_offer_v1(text,text,text),
  public.multilevel_preview_record_x_v1(text,text,text,uuid,text,text,timestamptz)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_x_offer_v1(text,text,text),
  public.multilevel_preview_record_x_v1(text,text,text,uuid,text,text,timestamptz)
  TO service_role;
COMMIT;
