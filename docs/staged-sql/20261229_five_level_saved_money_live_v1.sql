-- Live database only. scripts/build-five-level-live-sql.mjs places it after the early pool change.
-- What is owed includes the existing reward system, exactly as the final balance check reads it.
CREATE OR REPLACE FUNCTION veinvite_five_level.owed_v2(net text)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT public.read_outstanding_reward_liability(net,
  '0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e')::numeric;
$$;
REVOKE ALL ON FUNCTION veinvite_five_level.owed_v2(text) FROM PUBLIC,anon,authenticated,service_role;
