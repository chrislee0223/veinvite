-- Preview only. Keep sealing time proportional to the round size.
-- After autovacuum sees an emptied ledger table it records zero rows. A large round loaded and
-- sealed before the next autoanalyze was then checked with one full table scan per event.
-- Refresh the planner statistics inside the sealing transaction. No amount or rule changes.
BEGIN;
DO $guard$
BEGIN
 IF (SELECT mode FROM veinvite_multilevel_staging.policy_control WHERE policy_version='multilevel-v1')
   IS DISTINCT FROM 'STAGING_ONLY' THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END;
$guard$;
CREATE OR REPLACE FUNCTION public.multilevel_preview_seal_v2(
  p_network text,p_round_id bigint,p_digest text,p_count integer
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE raw bytea; result text;
BEGIN
  IF p_network IS NULL OR p_network NOT IN ('testnet','testnet-staging') OR p_count IS NULL
    OR p_count NOT BETWEEN 1 AND 96 THEN RAISE EXCEPTION 'INVALID_STAGE_SCOPE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('multilevel-v1:'||p_network||':'||p_round_id::text,0));
  SELECT string_agg(payload,''::bytea ORDER BY part_no) INTO raw
    FROM veinvite_multilevel_staging.upload_parts_v2
    WHERE network=p_network AND round_id=p_round_id AND digest=p_digest
    HAVING count(*)=p_count AND bool_and(parts=p_count);
  IF raw IS NULL OR encode(sha256(raw),'hex') IS DISTINCT FROM p_digest THEN
    RAISE EXCEPTION 'INCOMPLETE_OR_CORRUPT_STAGE';
  END IF;
  ANALYZE veinvite_multilevel_staging.verified_events,veinvite_multilevel_staging.verified_round_activity;
  result:=veinvite_multilevel_staging.seal_checked_v2(
    p_network,p_round_id,convert_from(raw,'UTF8')::jsonb,true);
  DELETE FROM veinvite_multilevel_staging.upload_parts_v2
    WHERE network=p_network AND round_id=p_round_id AND digest=p_digest;
  RETURN result;
END;
$$;

-- The seal guards read back every new entitlement. The name sorts before those guards.
CREATE FUNCTION veinvite_multilevel_staging.refresh_seal_statistics_v2()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  ANALYZE veinvite_multilevel_staging.entitlements,veinvite_multilevel_staging.return_ledger;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.refresh_seal_statistics_v2()
  FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_refresh_seal_statistics_v2 BEFORE UPDATE OF lifecycle
  ON veinvite_multilevel_staging.round_books FOR EACH ROW
  WHEN (OLD.lifecycle='FROZEN' AND NEW.lifecycle='SEALED')
  EXECUTE FUNCTION veinvite_multilevel_staging.refresh_seal_statistics_v2();
COMMIT;
