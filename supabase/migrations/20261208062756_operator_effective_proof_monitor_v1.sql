-- STAGED ONLY. Do not apply concurrently with the rolling reward activation.
-- Preserve all original checks, column names, ownership and access.
-- Only the four proof-event reads change to the canonical effective-proof reader.
-- Apply in a single transaction with a short lock timeout after independent QA.
BEGIN;
SET LOCAL lock_timeout = '2s';
DO $guard$
BEGIN
  IF md5(pg_get_viewdef('public.operator_data_quality'::regclass,true)) <> '6a2c8c52e139d51a7344a26c181df9ab' OR
     md5(pg_get_functiondef('public.read_mission_effective_proof_events_v1(text,text)'::regprocedure)) <> '9624135009af1320357eb15b1ecea2f2' THEN
    RAISE EXCEPTION 'Operator proof monitor source changed; review before applying';
  END IF;
  IF has_table_privilege('anon','public.operator_data_quality','SELECT') OR
     has_table_privilege('authenticated','public.operator_data_quality','SELECT') OR
     NOT has_table_privilege('service_role','public.operator_data_quality','SELECT') THEN
    RAISE EXCEPTION 'Unexpected operator view grants';
  END IF;
END;
$guard$;
CREATE OR REPLACE VIEW public.operator_data_quality AS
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
                   FROM public.read_mission_effective_proof_events_v1(i.invite_code, n.network) ev
                  WHERE ev.invite_code = i.invite_code AND ev.network = n.network AND ev.wallet_address = i.invitee_wallet AND ev.event_type = 'DAPP_REWARD'::text)) < 3) AS completed_missing_raw_reward_events,
            count(i.invite_code) FILTER (WHERE i.activation_network = n.network AND i.status = 'COMPLETED'::text AND NOT (EXISTS ( SELECT 1
                   FROM public.read_mission_effective_proof_events_v1(i.invite_code, n.network) ev
                  WHERE ev.invite_code = i.invite_code AND ev.network = n.network AND ev.wallet_address = i.invitee_wallet AND ev.event_type = 'ALLOCATION_VOTE'::text AND ev.block_number = i.vote_completed_block AND ev.block_timestamp = i.vote_completed_at AND ev.vote_round_id = i.vote_round_id))) AS completed_missing_raw_vote_event,
            count(i.invite_code) FILTER (WHERE i.activation_network = n.network AND i.reward_status = 'ELIGIBLE'::text AND (i.impact_sync_complete_at IS NULL OR (( SELECT count(DISTINCT ev.app_id) AS count
                   FROM public.read_mission_effective_proof_events_v1(i.invite_code, n.network) ev
                  WHERE ev.invite_code = i.invite_code AND ev.network = n.network AND ev.wallet_address = i.invitee_wallet AND ev.event_type = 'DAPP_REWARD'::text)) < 3 OR NOT (EXISTS ( SELECT 1
                   FROM public.read_mission_effective_proof_events_v1(i.invite_code, n.network) ev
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
DO $guard$
BEGIN
  IF has_table_privilege('anon','public.operator_data_quality','SELECT') OR
     has_table_privilege('authenticated','public.operator_data_quality','SELECT') OR
     NOT has_table_privilege('service_role','public.operator_data_quality','SELECT') THEN
    RAISE EXCEPTION 'Unexpected operator view grants after replacement';
  END IF;
END;
$guard$;

COMMIT;
