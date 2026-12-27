-- The leader is chosen among direct inviters who were active in the round themselves.
-- Nobody active: the whole leader share returns to the next pool, as when nobody was invited.
-- Changes only the counting inside the existing final check. No table and no recorded amount changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $leader$
DECLARE body text:=replace(pg_get_functiondef('veinvite_multilevel_staging.guard_exact_settlement_v1()'::regprocedure),chr(13),'');
 -- The leader part counts onboardings in four places. The other parts use v_kind and never match.
 marker CONSTANT text:='event_kind=''ONBOARDING''';
 active CONSTANT text:=' AND evidence#>>''{uplines,0,active}''=''true''';
BEGIN
 IF strpos(body,'{uplines,0,active}')>0 THEN RAISE EXCEPTION 'LEADER_ACTIVITY_ALREADY_APPLIED'; END IF;
 IF length(body)-length(replace(body,marker,''))<>4*length(marker) THEN RAISE EXCEPTION 'LEADER_SOURCE_DRIFT'; END IF;
 EXECUTE replace(body,marker,marker||active);
END $leader$;
COMMIT;
