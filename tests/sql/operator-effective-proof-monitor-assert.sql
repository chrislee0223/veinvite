\set ON_ERROR_STOP on
-- Synthetic records only, disposable PostgreSQL. Actual catalog reader and old view.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA reward_admission_bridge;
CREATE TABLE public.invitations(
 id bigint PRIMARY KEY,invite_code text UNIQUE,invitee_wallet text,activation_network text,
 eligibility_check_id bigint,activation_block bigint,created_at timestamptz,activated_at timestamptz,
 status text,reward_status text,apps_completed integer,rewards_received integer,vot3_converted boolean,
 vote_completed boolean,apps_completed_block bigint,vot3_converted_block bigint,vote_completed_block bigint,
 vote_completed_at timestamptz,vote_round_id bigint,sybil_status text,impact_sync_complete_at timestamptz,
 impact_last_synced_at timestamptz,reward_cohort_round_id bigint
);
CREATE TABLE public.eligibility_check_events(id bigint,invite_code text,wallet_address text,network text,outcome text,checked_block bigint);
CREATE TABLE public.reward_queue_entries(invite_code text);
CREATE TABLE public.reward_payouts(invite_code text,round_id bigint,status text);
CREATE TABLE public.reward_rounds(id bigint,network text);
CREATE TABLE public.invite_impact_events(invite_code text,network text,wallet_address text,event_type text,tx_id text,block_number bigint,block_timestamp timestamptz,app_id text,vote_round_id bigint,amount_wei text,tx_index bigint,clause_index bigint);
CREATE TABLE reward_admission_bridge.mission_retry_attempts_v1(id bigint,invitation_id bigint,network text,invite_code text,attempt_no integer);
CREATE TABLE reward_admission_bridge.mission_two_round_resolution_v1(invitation_id bigint,network text,dapp_round_id bigint,events jsonb);
CREATE TABLE reward_admission_bridge.mission_retry_settlement_bindings_v1(attempt_id bigint,invitation_id bigint,network text,finalized_through_block bigint);
CREATE TABLE reward_admission_bridge.mission_retry_attempt_events_v1(attempt_id bigint,event_type text,tx_id text,block_number bigint,block_timestamp timestamptz,app_id text,vote_round_id bigint,amount_wei text,tx_index integer,clause_index integer);
CREATE OR REPLACE FUNCTION public.read_mission_effective_proof_events_v1(p_invite_code text, p_network text)
 RETURNS TABLE(invite_code text, network text, wallet_address text, event_type text, tx_id text, block_number bigint, block_timestamp timestamp with time zone, app_id text, vote_round_id bigint, amount_wei text, tx_index bigint, clause_index bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
 WITH latest AS (
   SELECT a.id,a.invitation_id,a.network,a.invite_code
   FROM reward_admission_bridge.mission_retry_attempts_v1 a
   WHERE a.invite_code=p_invite_code AND a.network=p_network
   ORDER BY a.attempt_no DESC LIMIT 1
 ), original AS (
   SELECT i.invite_code,i.activation_network,lower(i.invitee_wallet) wallet_address,r.events
   FROM public.invitations i JOIN reward_admission_bridge.mission_two_round_resolution_v1 r
     ON r.invitation_id=i.id AND r.network=i.activation_network AND r.dapp_round_id=i.reward_cohort_round_id
   WHERE i.invite_code=p_invite_code AND i.activation_network=p_network
     AND NOT EXISTS(SELECT 1 FROM latest)
 )
 SELECT e.invite_code,e.network,e.wallet_address,e.event_type,e.tx_id,
   e.block_number,e.block_timestamp,e.app_id,e.vote_round_id,e.amount_wei,
   e.tx_index,e.clause_index
 FROM public.invite_impact_events e
 WHERE e.invite_code=p_invite_code AND e.network=p_network
   AND NOT EXISTS(SELECT 1 FROM latest) AND NOT EXISTS(SELECT 1 FROM original)
 UNION ALL
 SELECT o.invite_code,o.activation_network,o.wallet_address,x.event_type,x.tx_id,
   x.block_number,x.block_timestamp,x.app_id,x.vote_round_id,x.amount_wei,x.tx_index,x.clause_index
 FROM original o CROSS JOIN LATERAL jsonb_to_recordset(o.events) AS x(event_type text,tx_id text,block_number bigint,
   block_timestamp timestamptz,app_id text,vote_round_id bigint,amount_wei text,tx_index bigint,clause_index bigint)
 UNION ALL
 SELECT a.invite_code,a.network,lower(i.invitee_wallet),e.event_type,e.tx_id,
   e.block_number,e.block_timestamp,e.app_id,e.vote_round_id,e.amount_wei,
   e.tx_index::bigint,e.clause_index::bigint
 FROM latest a
 JOIN public.invitations i ON i.id=a.invitation_id AND i.invite_code=a.invite_code
    AND i.activation_network=a.network
 JOIN reward_admission_bridge.mission_retry_settlement_bindings_v1 b
    ON b.attempt_id=a.id AND b.invitation_id=i.id AND b.network=a.network
 JOIN reward_admission_bridge.mission_retry_attempt_events_v1 e ON e.attempt_id=a.id
 WHERE e.block_number<=b.finalized_through_block;
$function$;

REVOKE ALL ON FUNCTION public.read_mission_effective_proof_events_v1(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_mission_effective_proof_events_v1(text,text) TO service_role;
CREATE VIEW public.operator_data_quality AS
 WITH networks(network) AS (
         VALUES ('mainnet'::text), ('testnet'::text), ('testnet-staging'::text)
        ), base AS (
         SELECT n.network,
            count(i.invite_code) FILTER (WHERE i.invitee_wallet IS NOT NULL AND i.activation_network = n.network AND (i.eligibility_check_id IS NULL OR NOT (EXISTS ( SELECT 1
                   FROM eligibility_check_events e
                  WHERE e.id = i.eligibility_check_id AND e.invite_code = i.invite_code AND e.wallet_address = i.invitee_wallet AND e.network = i.activation_network AND e.outcome = 'ELIGIBLE'::text AND e.checked_block <= i.activation_block))) AND NOT (i.created_at < '2026-08-23 09:05:00+00'::timestamp with time zone AND COALESCE(i.activated_at, i.created_at) < '2026-08-23 09:05:00+00'::timestamp with time zone AND (i.status = ANY (ARRAY['ACTIVATING'::text, 'CANCELLED'::text])) AND (i.reward_status = ANY (ARRAY['NONE'::text, 'PENDING'::text, 'FORFEITED'::text])) AND NOT (EXISTS ( SELECT 1
                   FROM reward_queue_entries q
                  WHERE q.invite_code = i.invite_code)) AND NOT (EXISTS ( SELECT 1
                   FROM reward_payouts rp
                  WHERE rp.invite_code = i.invite_code)))) AS accepted_missing_entry_proof,
            count(i.invite_code) FILTER (WHERE i.activation_network = n.network AND i.invitee_wallet IS NOT NULL AND i.eligibility_check_id IS NOT NULL AND (i.status = ANY (ARRAY['ACTIVATING'::text, 'UNDER_REVIEW'::text, 'COMPLETED'::text])) AND COALESCE(i.apps_completed, 0) >= 3 AND COALESCE(i.rewards_received, 0) >= 3 AND COALESCE(i.vot3_converted, false) AND COALESCE(i.vote_completed, false) AND i.apps_completed_block IS NOT NULL AND i.vot3_converted_block IS NOT NULL AND i.vote_completed_block IS NOT NULL AND (i.sybil_status = ANY (ARRAY['NOT_CHECKED'::text, 'REVIEW'::text]))) AS unresolved_sybil_after_vote,
            count(i.invite_code) FILTER (WHERE i.activation_network = n.network AND i.status = 'COMPLETED'::text AND i.impact_sync_complete_at IS NULL) AS completed_missing_impact_evidence,
            count(i.invite_code) FILTER (WHERE i.activation_network = n.network AND i.status = 'COMPLETED'::text AND (( SELECT count(DISTINCT ev.app_id) AS count
                   FROM invite_impact_events ev
                  WHERE ev.invite_code = i.invite_code AND ev.network = n.network AND ev.wallet_address = i.invitee_wallet AND ev.event_type = 'DAPP_REWARD'::text)) < 3) AS completed_missing_raw_reward_events,
            count(i.invite_code) FILTER (WHERE i.activation_network = n.network AND i.status = 'COMPLETED'::text AND NOT (EXISTS ( SELECT 1
                   FROM invite_impact_events ev
                  WHERE ev.invite_code = i.invite_code AND ev.network = n.network AND ev.wallet_address = i.invitee_wallet AND ev.event_type = 'ALLOCATION_VOTE'::text AND ev.block_number = i.vote_completed_block AND ev.block_timestamp = i.vote_completed_at AND ev.vote_round_id = i.vote_round_id))) AS completed_missing_raw_vote_event,
            count(i.invite_code) FILTER (WHERE i.activation_network = n.network AND i.reward_status = 'ELIGIBLE'::text AND (i.impact_sync_complete_at IS NULL OR (( SELECT count(DISTINCT ev.app_id) AS count
                   FROM invite_impact_events ev
                  WHERE ev.invite_code = i.invite_code AND ev.network = n.network AND ev.wallet_address = i.invitee_wallet AND ev.event_type = 'DAPP_REWARD'::text)) < 3 OR NOT (EXISTS ( SELECT 1
                   FROM invite_impact_events ev
                  WHERE ev.invite_code = i.invite_code AND ev.network = n.network AND ev.wallet_address = i.invitee_wallet AND ev.event_type = 'ALLOCATION_VOTE'::text AND ev.block_number = i.vote_completed_block AND ev.block_timestamp = i.vote_completed_at AND ev.vote_round_id = i.vote_round_id)))) AS eligible_missing_raw_evidence,
            count(i.invite_code) FILTER (WHERE i.activation_network = n.network AND i.invitee_wallet IS NOT NULL AND i.eligibility_check_id IS NOT NULL AND (i.status = ANY (ARRAY['ACTIVATING'::text, 'UNDER_REVIEW'::text])) AND i.impact_sync_complete_at IS NULL AND COALESCE(i.apps_completed, 0) >= 3 AND COALESCE(i.rewards_received, 0) >= 3 AND COALESCE(i.vot3_converted, false) AND COALESCE(i.vote_completed, false) AND i.apps_completed_block IS NOT NULL AND i.vot3_converted_block IS NOT NULL AND i.vote_completed_block IS NOT NULL AND COALESCE(i.impact_last_synced_at, i.activated_at, i.created_at) < (now() - '26:00:00'::interval)) AS stale_incomplete_reconciliation
           FROM networks n
             LEFT JOIN invitations i ON true
          GROUP BY n.network
        ), payout_mismatch AS (
         SELECT n.network,
            (( SELECT count(*) AS count
                   FROM reward_payouts rp
                     JOIN reward_rounds rr ON rr.id = rp.round_id
                     JOIN invitations i ON i.invite_code = rp.invite_code
                  WHERE rr.network = n.network AND rp.status = 'PAID'::text AND i.reward_status <> 'PAID'::text)) + (( SELECT count(*) AS count
                   FROM invitations i
                  WHERE i.activation_network = n.network AND i.reward_status = 'PAID'::text AND NOT (EXISTS ( SELECT 1
                           FROM reward_payouts rp
                             JOIN reward_rounds rr ON rr.id = rp.round_id
                          WHERE rp.invite_code = i.invite_code AND rp.status = 'PAID'::text AND rr.network = n.network)))) AS payout_state_mismatches
           FROM networks n
        )
 SELECT b.network,
    b.accepted_missing_entry_proof,
    b.unresolved_sybil_after_vote,
    b.completed_missing_impact_evidence,
    b.completed_missing_raw_reward_events,
    b.completed_missing_raw_vote_event,
    b.eligible_missing_raw_evidence,
    b.stale_incomplete_reconciliation,
    p.payout_state_mismatches,
    b.accepted_missing_entry_proof = 0 AND b.unresolved_sybil_after_vote = 0 AND b.completed_missing_impact_evidence = 0 AND b.completed_missing_raw_reward_events = 0 AND b.completed_missing_raw_vote_event = 0 AND b.eligible_missing_raw_evidence = 0 AND b.stale_incomplete_reconciliation = 0 AND p.payout_state_mismatches = 0 AS is_clean
   FROM base b
     JOIN payout_mismatch p USING (network)
  ORDER BY b.network;
GRANT SELECT ON public.operator_data_quality TO service_role;

-- 1 legacy original, 2 canonical original, 3 retry with previous incomplete raw proof.
INSERT INTO public.invitations
SELECT i,'FIXTURE'||i,'wallet'||i,'mainnet',i,10,'2026-12-01','2026-12-01',
 'COMPLETED','ELIGIBLE',3,3,true,true,20,30,40,'2026-12-02',128,'CLEAR','2026-12-02','2026-12-02',127
FROM generate_series(1,3) i;
INSERT INTO public.eligibility_check_events
SELECT id,invite_code,invitee_wallet,activation_network,'ELIGIBLE',9 FROM public.invitations;
INSERT INTO public.invite_impact_events
SELECT 'FIXTURE1','mainnet','wallet1','DAPP_REWARD','a'||g,20,'2026-12-01','app'||g,NULL,'1',0,g FROM generate_series(1,3) g;
INSERT INTO public.invite_impact_events VALUES
('FIXTURE1','mainnet','wallet1','ALLOCATION_VOTE','v',40,'2026-12-02',NULL,128,NULL,0,0),
('FIXTURE3','mainnet','wallet3','DAPP_REWARD','old',20,'2026-12-01','app1',NULL,'1',0,0);
INSERT INTO reward_admission_bridge.mission_two_round_resolution_v1
SELECT 2,'mainnet',127,jsonb_agg(to_jsonb(e)-'invite_code'-'network'-'wallet_address')
FROM public.invite_impact_events e WHERE invite_code='FIXTURE1';
INSERT INTO reward_admission_bridge.mission_retry_attempts_v1 VALUES(30,3,'mainnet','FIXTURE3',1),(31,3,'mainnet','FIXTURE3',2);
INSERT INTO reward_admission_bridge.mission_retry_settlement_bindings_v1 VALUES(30,3,'mainnet',100),(31,3,'mainnet',40);
INSERT INTO reward_admission_bridge.mission_retry_attempt_events_v1
SELECT 31,event_type,tx_id,block_number,block_timestamp,app_id,vote_round_id,amount_wei,tx_index::integer,clause_index::integer
FROM public.invite_impact_events WHERE invite_code='FIXTURE1';
-- Previous attempt has full proof but cannot substitute for latest.
INSERT INTO reward_admission_bridge.mission_retry_attempt_events_v1
SELECT 30,event_type,tx_id,block_number,block_timestamp,app_id,vote_round_id,amount_wei,tx_index::integer,clause_index::integer
FROM public.invite_impact_events WHERE invite_code='FIXTURE1';
DO $qa$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.operator_data_quality WHERE network='mainnet' AND completed_missing_raw_reward_events=2 AND completed_missing_raw_vote_event=2 AND eligible_missing_raw_evidence=2) THEN RAISE EXCEPTION 'Old view must reproduce original and retry false positives'; END IF;
END; $qa$;
-- Apply exact staged view text only, not live fingerprint guards, in isolated fixture.
\i :candidate_view
DO $qa$ BEGIN
 IF EXISTS (SELECT 1 FROM public.operator_data_quality WHERE NOT is_clean) THEN RAISE EXCEPTION 'Valid original/retry proofs must pass'; END IF;
 IF has_table_privilege('anon','public.operator_data_quality','SELECT') OR has_table_privilege('authenticated','public.operator_data_quality','SELECT') OR NOT has_table_privilege('service_role','public.operator_data_quality','SELECT') THEN RAISE EXCEPTION 'View privilege regression'; END IF;
END; $qa$;
-- Negative: latest proof loses its third distinct app (duplicate plus beyond-finality replacement),
-- and vote no longer matches the invitation checkpoint. Prior full attempt cannot rescue it.
UPDATE reward_admission_bridge.mission_retry_attempt_events_v1 SET app_id='app2' WHERE attempt_id=31 AND app_id='app3';
INSERT INTO reward_admission_bridge.mission_retry_attempt_events_v1 VALUES(31,'DAPP_REWARD','future',41,'2026-12-02','app3',NULL,'1',0,0);
UPDATE reward_admission_bridge.mission_retry_attempt_events_v1 SET vote_round_id=129 WHERE attempt_id=31 AND event_type='ALLOCATION_VOTE';
DO $qa$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.operator_data_quality WHERE network='mainnet' AND completed_missing_raw_reward_events=1 AND completed_missing_raw_vote_event=1 AND eligible_missing_raw_evidence=1 AND NOT is_clean AND payout_state_mismatches=0) THEN RAISE EXCEPTION 'Invalid latest attempt was not detected'; END IF;
 IF EXISTS(SELECT 1 FROM public.operator_data_quality WHERE network<>'mainnet' AND NOT is_clean) THEN RAISE EXCEPTION 'Network leakage'; END IF;
END; $qa$;
-- Missing binding cannot fall back to prior attempt or original event history.
DELETE FROM reward_admission_bridge.mission_retry_settlement_bindings_v1 WHERE attempt_id=31;
INSERT INTO public.invite_impact_events
SELECT 'FIXTURE3','mainnet','wallet3',event_type,tx_id,block_number,block_timestamp,app_id,vote_round_id,amount_wei,tx_index,clause_index FROM public.invite_impact_events WHERE invite_code='FIXTURE1';
DO $qa$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.operator_data_quality WHERE network='mainnet' AND completed_missing_raw_reward_events=1 AND completed_missing_raw_vote_event=1 AND eligible_missing_raw_evidence=1) THEN RAISE EXCEPTION 'Unbound retry must not fall back to raw proof'; END IF;
END; $qa$;
-- Legacy wrong wallet / vote block mismatch must remain errors, regardless of other network evidence.
UPDATE public.invite_impact_events SET wallet_address='other' WHERE invite_code='FIXTURE1' AND app_id='app3';
UPDATE public.invite_impact_events SET block_number=39 WHERE invite_code='FIXTURE1' AND event_type='ALLOCATION_VOTE';
DO $qa$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.operator_data_quality WHERE network='mainnet' AND completed_missing_raw_reward_events=2 AND completed_missing_raw_vote_event=2 AND eligible_missing_raw_evidence=2) THEN RAISE EXCEPTION 'Legacy invalid proof not detected'; END IF;
END; $qa$;
-- Payment discrepancy detection unchanged.
INSERT INTO public.reward_rounds VALUES(1,'mainnet');
INSERT INTO public.reward_payouts VALUES('FIXTURE1',1,'PAID');
DO $qa$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.operator_data_quality WHERE network='mainnet' AND payout_state_mismatches=1) THEN RAISE EXCEPTION 'Payout mismatch hidden'; END IF;
END; $qa$;
SELECT 'operator-effective-proof-monitor-qa-pass' AS result;
