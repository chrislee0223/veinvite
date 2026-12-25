-- NOT APPLIED ANYWHERE. Production change for review. Requires a backup and explicit approval.
-- Never run this file alone. scripts/build-five-level-live-sql.mjs places it after the ledger and
-- the two legacy cutover files, in one transaction.
-- The app has one on-chain balance. Until now the existing reward system could treat all of it as its
-- own: its quote is (balance - known obligations) / members. This file makes the money of the
-- five-level ledger a known obligation, and gives the missions that started under the old policy
-- their own part of the first pool. Has no effect until switch_on_v1 is called.

DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('public.read_outstanding_reward_liability(text,text)'::regprocedure))
   IS DISTINCT FROM '5cadea6095bb8b65141bd124214fa11d'
  OR md5(pg_get_functiondef('public.commit_reward_vote_window_rolling_v2(text,text,numeric,timestamptz,bigint)'::regprocedure))
   IS DISTINCT FROM '97e2b63b138151f853487ece5a3fd671'
 THEN RAISE EXCEPTION 'FIVE_LEVEL_LIVE_SOURCE_DRIFT'; END IF;
END;
$preflight$;

-- No mission can start and finish under the new policy within the first round, so the 60% for new
-- referrals has no recipient in it. That part pays the missions that started before the cutover.
CREATE TABLE veinvite_five_level.old_missions_share_v1(
 network text PRIMARY KEY CHECK(network='mainnet'),
 round_id bigint NOT NULL,
 amount numeric(78,0) NOT NULL CHECK(amount>=0),
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_five_level.funded_v2
);
ALTER TABLE veinvite_five_level.old_missions_share_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_five_level.old_missions_share_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON veinvite_five_level.old_missions_share_v1
 FOR EACH ROW EXECUTE FUNCTION veinvite_five_level.forbid_money_history_mutation_v1();

CREATE FUNCTION veinvite_five_level.set_aside_old_missions_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO veinvite_five_level.old_missions_share_v1(network,round_id,amount)
 SELECT b.network,b.round_id,b.budget_onboarding_wei FROM veinvite_five_level.round_books b
 JOIN veinvite_five_level.launch_v2 l ON l.network=b.network AND l.first_round=b.round_id
 WHERE b.network=NEW.network AND b.round_id=NEW.round_id AND b.policy_version='multilevel-v1';
 RETURN NULL;
END;
$$;
CREATE TRIGGER set_aside_old_missions AFTER INSERT ON veinvite_five_level.funded_v2
 FOR EACH ROW EXECUTE FUNCTION veinvite_five_level.set_aside_old_missions_v1();

-- The unused 60% returns to the second pool. What was set aside is taken out of that return once.
CREATE FUNCTION veinvite_five_level.set_aside_due_v1(net text,r bigint)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT amount FROM veinvite_five_level.old_missions_share_v1
  WHERE network=net AND round_id=r-1),0);
$$;

-- Everything the five-level ledger received, less what it paid and what it set aside. A payment is
-- subtracted only after finality, so this can be too high for a few minutes but never too low.
-- Does not look at the switch: a paused ledger still owns its money.
CREATE FUNCTION veinvite_five_level.own_money_v1(net text)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT (SELECT coalesce(sum(fresh),0) FROM veinvite_five_level.funded_v2 WHERE network=net)
  -(SELECT coalesce(sum(t.amount),0) FROM veinvite_five_level.transfers_v2 t
    JOIN veinvite_five_level.receipts_v2 USING(id) WHERE t.network=net)
  -(SELECT coalesce(sum(amount),0) FROM veinvite_five_level.old_missions_share_v1 WHERE network=net);
$$;

-- A new allocation is in the balance some minutes before the ledger has recorded it. Until then the
-- existing system must not price new shares, or it would take that allocation.
CREATE FUNCTION veinvite_five_level.old_quotes_wait_v1(net text)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM veinvite_five_level.launch_v2 WHERE network=net AND activated<=clock_timestamp())
  AND NOT EXISTS(SELECT FROM veinvite_five_level.pool_windows_v2 w WHERE w.network=net
   AND w.opens<=clock_timestamp() AND w.closes>clock_timestamp()
   AND veinvite_five_level.pool_status_v2(net,w.round_id)='READY');
$$;
REVOKE ALL ON FUNCTION veinvite_five_level.set_aside_old_missions_v1(),veinvite_five_level.set_aside_due_v1(text,bigint),
 veinvite_five_level.own_money_v1(text),veinvite_five_level.old_quotes_wait_v1(text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Exact one-place edits of functions whose source was checked above or created in this transaction.
CREATE FUNCTION pg_temp.edit(target regprocedure,old_text text,new_text text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE body text:=pg_get_functiondef(target);
BEGIN
 IF (length(body)-length(replace(body,old_text,'')))<>length(old_text)
 THEN RAISE EXCEPTION 'EDIT_NOT_UNIQUE %',target; END IF;
 EXECUTE replace(body,old_text,new_text);
END;
$$;

SELECT pg_temp.edit('public.read_outstanding_reward_liability(text,text)',
 '    v_elastic_contingent +',
 '    veinvite_five_level.own_money_v1(v_network) +
    v_elastic_contingent +');

-- A member whose share is already protected keeps it and is not delayed.
SELECT pg_temp.edit('public.commit_reward_vote_window_rolling_v2(text,text,numeric,timestamptz,bigint)',
 ' SELECT * INTO q FROM reward_admission_bridge.vote_window_rolling_quotes_v2 w',
 ' IF veinvite_five_level.old_quotes_wait_v1(p_network) AND NOT EXISTS(
   SELECT 1 FROM reward_admission_bridge.vote_window_rolling_members_v2 m
   WHERE m.network=p_network AND m.vote_round_id=inv.vote_round_id AND m.invitation_id=inv.id)
 THEN RETURN jsonb_build_object(''mode'',''DEFER'',''reason'',''FIVE_LEVEL_POOL_PENDING'',''reserved'',false); END IF;

 SELECT * INTO q FROM reward_admission_bridge.vote_window_rolling_quotes_v2 w');

SELECT pg_temp.edit('veinvite_five_level.fund_v2(text,bigint)',
 ' total:=deposit+expired+prior;',
 ' prior:=prior-veinvite_five_level.set_aside_due_v1(net,r);
 IF prior<0 THEN RAISE EXCEPTION ''OLD_MISSIONS_SHARE_NOT_RETURNED''; END IF;
 total:=deposit+expired+prior;');

-- A pool is published only if the balance also covers everything the existing system still owes.
SELECT pg_temp.edit('public.multilevel_preview_finish_pool_v2(text,bigint,uuid,text,timestamptz,text,text,text)',
 'IF remaining<0 OR p_balance::numeric<committed+remaining OR',
 'IF remaining<0 OR p_balance::numeric<committed+remaining OR
       p_balance::numeric<public.read_outstanding_reward_liability(p_network,
        ''0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e'')::numeric OR');

-- The emergency stop of the live app also stops new payments of this ledger. A transfer that is already
-- signed and recorded is still followed to its end.
SELECT pg_temp.edit('public.multilevel_preview_commit_send_v2(text,text,uuid,text,text,text,text,bigint)',
 ' PERFORM 1 FROM veinvite_five_level.transfer_work_v2',
 ' IF NOT EXISTS(SELECT FROM public.reward_runtime_config
   WHERE id=1 AND mainnet_funded_rewards_enabled AND NOT emergency_rewards_paused)
 THEN RAISE EXCEPTION ''EMERGENCY_REWARD_PAUSE''; END IF;
 PERFORM 1 FROM veinvite_five_level.transfer_work_v2');

-- Operator only. One call records the same boundary for both systems. Run it after the first block
-- of the round and before its allocation is moved into the reward pool.
CREATE FUNCTION veinvite_five_level.switch_on_v1(first_round bigint,first_block bigint,opened timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF opened IS NULL OR opened>clock_timestamp() OR opened<clock_timestamp()-interval '6 hours'
 THEN RAISE EXCEPTION 'SWITCH_ON_OUTSIDE_FIRST_HOURS'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_reward_reservation_mainnet',0));
 IF EXISTS(SELECT FROM reward_admission_bridge.vote_window_rolling_quotes_v2
   WHERE network='mainnet' AND vote_round_id>=first_round)
 THEN RAISE EXCEPTION 'OLD_QUOTE_IN_FIRST_ROUND'; END IF;
 UPDATE veinvite_five_level.policy_control SET mode='LIVE',production_activated_at=clock_timestamp()
 WHERE policy_version='multilevel-v1' AND mode='OFF' AND production_activated_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'ALREADY_SWITCHED_ON'; END IF;
 INSERT INTO reward_admission_bridge.five_level_cutover_v1(network,first_round_id,first_block)
 VALUES('mainnet',first_round,first_block);
 PERFORM veinvite_five_level.start_v2('mainnet',first_round,first_block,opened);
END;
$$;

-- Emergency stop for claims, settlement and transfers of the new ledger. Claim deadlines keep running,
-- and the existing system prices no new shares while it is stopped.
CREATE FUNCTION veinvite_five_level.pause_v1(stop boolean)
RETURNS text LANGUAGE sql SET search_path=pg_catalog AS $$
 UPDATE veinvite_five_level.policy_control SET mode=CASE WHEN stop THEN 'OFF' ELSE 'LIVE' END
 WHERE policy_version='multilevel-v1' AND production_activated_at IS NOT NULL RETURNING mode;
$$;
REVOKE ALL ON FUNCTION veinvite_five_level.switch_on_v1(bigint,bigint,timestamptz),veinvite_five_level.pause_v1(boolean)
 FROM PUBLIC,anon,authenticated,service_role;
