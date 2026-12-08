\set ON_ERROR_STOP on
-- Disposable test database, catalog-derived column types only. No real user data.
CREATE SCHEMA reward_admission_bridge;
CREATE TABLE public.reward_x_promotion_splits (
  "id" bigint,
  "queue_entry_id" bigint,
  "invite_code" text,
  "network" text,
  "recipient_wallet" text,
  "reservation_amount_wei" numeric(78,0),
  "base_amount_wei" numeric(78,0),
  "promotion_amount_wei" numeric(78,0),
  "source_reward_cohort_round_id" bigint,
  "source_allocation_receipt_id" bigint,
  "mode" text,
  "policy_version" text,
  "created_at" timestamp with time zone,
  "promotion_rate_bps" integer,
  "promotion_cap_wei" numeric(78,0)
);

CREATE TABLE public.reward_queue_entries (
  "id" bigint,
  "invite_code" text,
  "recipient_wallet" text,
  "status" text,
  "created_at" timestamp with time zone,
  "network" text,
  "reserved_amount_wei" numeric(78,0),
  "reserved_at" timestamp with time zone
);

CREATE TABLE public.invitations (
  "id" uuid,
  "created_at" timestamp with time zone,
  "invite_code" text,
  "inviter_wallet" text,
  "status" text,
  "activation_network" text,
  "reward_cohort_round_id" bigint,
  "reward_funding_allocation_receipt_id" bigint
);

CREATE TABLE public.reward_x_promotion_obligations (
  "id" bigint,
  "split_id" bigint,
  "invite_code" text,
  "network" text,
  "recipient_wallet" text,
  "promotion_amount_wei" numeric(78,0),
  "source_reward_cohort_round_id" bigint,
  "source_allocation_receipt_id" bigint,
  "policy_version" text,
  "financial_state" text,
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone
);

CREATE TABLE public.reward_payouts (
  "id" bigint,
  "invite_code" text,
  "recipient_wallet" text,
  "amount_wei" numeric(78,0),
  "status" text,
  "tx_id" text,
  "created_at" timestamp with time zone,
  "paid_at" timestamp with time zone,
  "public_proof_id" uuid
);

CREATE TABLE public.reward_receipts (
  "id" bigint,
  "payout_id" bigint,
  "settlement_id" bigint,
  "network" text,
  "invite_code" text,
  "recipient_wallet" text,
  "amount_wei" numeric(78,0),
  "tx_id" text,
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone
);

CREATE TABLE public.reward_x_promotion_payout_signed_transactions (
  "id" bigint,
  "intent_id" bigint,
  "network" text,
  "tx_id" text,
  "operator_wallet" text,
  "created_at" timestamp with time zone,
  "manifest_id" bigint,
  "manifest_hash" text
);

CREATE TABLE public.reward_x_promotion_payout_intents (
  "id" bigint,
  "obligation_id" bigint,
  "verification_id" bigint,
  "split_id" bigint,
  "invite_code" text,
  "network" text,
  "recipient_wallet" text,
  "amount_wei" numeric(78,0),
  "source_reward_cohort_round_id" bigint,
  "source_allocation_receipt_id" bigint,
  "x_post_id" text,
  "x_author_id" text,
  "public_proof_id" uuid,
  "policy_version" text,
  "created_at" timestamp with time zone
);

CREATE TABLE public.reward_x_promotion_payout_submissions (
  "id" bigint,
  "intent_id" bigint,
  "signed_transaction_id" bigint,
  "network" text,
  "tx_id" text,
  "operator_wallet" text,
  "manifest_id" bigint,
  "manifest_hash" text
);

CREATE TABLE public.reward_x_promotion_post_verifications (
  "id" bigint,
  "obligation_id" bigint,
  "split_id" bigint,
  "invite_code" text,
  "network" text,
  "recipient_wallet" text,
  "x_post_id" text,
  "x_author_id" text,
  "verification_state" text,
  "invalidated_at" timestamp with time zone,
  "created_at" timestamp with time zone
);

CREATE TABLE public.reward_x_promotion_payout_settlements (
  "id" bigint,
  "intent_id" bigint,
  "network" text,
  "tx_id" text,
  "paid_at" timestamp with time zone
);

CREATE TABLE public.reward_x_promotion_receipts (
  "id" bigint,
  "intent_id" bigint,
  "settlement_id" bigint,
  "obligation_id" bigint,
  "split_id" bigint,
  "invite_code" text,
  "network" text,
  "source_reward_cohort_round_id" bigint,
  "source_allocation_receipt_id" bigint,
  "recipient_wallet" text,
  "amount_wei" numeric(78,0),
  "public_proof_id" uuid,
  "x_post_id" text,
  "x_author_id" text,
  "tx_id" text,
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone
);

CREATE TABLE public.reward_runtime_config (
  "id" smallint,
  "reward_x_promotion_enabled" boolean,
  "reward_x_promotion_shadow_enabled" boolean,
  "reward_x_promotion_policy_version" text,
  "reward_x_promotion_shadow_started_at" timestamp with time zone,
  "reward_x_promotion_live_started_at" timestamp with time zone,
  "reward_x_promotion_v3_cutover_at" timestamp with time zone,
  "reward_x_promotion_v3_sunset_at" timestamp with time zone
);

CREATE TABLE reward_admission_bridge.mission_retry_attempts_v1 (
  "id" bigint,
  "invitation_id" uuid,
  "invite_code" text,
  "network" text,
  "attempt_no" integer
);

CREATE TABLE reward_admission_bridge.mission_retry_settlement_bindings_v1 (
  "attempt_id" bigint,
  "invitation_id" uuid,
  "network" text,
  "completion_round_id" bigint,
  "funding_allocation_receipt_id" bigint,
  "completion_event_id" bigint,
  "completion_block" bigint
);

CREATE TABLE reward_admission_bridge.mission_retry_attempt_events_v1 (
  "id" bigint,
  "attempt_id" bigint,
  "amount_wei" text,
  "tx_id" text,
  "tx_index" integer,
  "clause_index" integer
);
CREATE VIEW reward_admission_bridge.mission_effective_reward_funding_v1 AS
 SELECT i.id AS invitation_id,
    i.invite_code,
    i.activation_network AS network,
        CASE
            WHEN a.id IS NULL THEN i.reward_cohort_round_id
            ELSE b.completion_round_id
        END AS reward_cohort_round_id,
        CASE
            WHEN a.id IS NULL THEN i.reward_funding_allocation_receipt_id
            ELSE b.funding_allocation_receipt_id
        END AS reward_funding_allocation_receipt_id,
    a.id AS attempt_id,
    b.completion_event_id,
    b.completion_block,
    e.tx_index AS completion_tx_index,
    e.clause_index AS completion_clause_index,
    e.tx_id AS completion_tx_id
   FROM invitations i
     LEFT JOIN LATERAL ( SELECT m.id
           FROM reward_admission_bridge.mission_retry_attempts_v1 m
          WHERE m.invitation_id = i.id AND m.network = i.activation_network
          ORDER BY m.attempt_no DESC
         LIMIT 1) a ON true
     LEFT JOIN reward_admission_bridge.mission_retry_settlement_bindings_v1 b ON b.invitation_id = i.id AND b.attempt_id = a.id AND b.network = i.activation_network
     LEFT JOIN reward_admission_bridge.mission_retry_attempt_events_v1 e ON e.id = b.completion_event_id AND e.attempt_id = a.id;
CREATE OR REPLACE FUNCTION public.calculate_reward_x_promotion_additive_v2(p_reservation_amount_wei numeric)
 RETURNS TABLE(base_amount_wei numeric, promotion_amount_wei numeric, promotion_rate_bps integer, promotion_cap_wei numeric)
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_bonus_wei constant numeric(78,0) := 10000000000000000000;
  v_reservation numeric(78,0);
begin
  if p_reservation_amount_wei <= 0
     or p_reservation_amount_wei <> trunc(p_reservation_amount_wei) then
    raise exception 'REWARD_X_PROMOTION_INVALID_RESERVATION';
  end if;

  v_reservation := p_reservation_amount_wei::numeric(78,0);

  -- v2 is an additive campaign bonus. The immutable referral reservation is
  -- never reduced to fund the X promotion.
  return query
  select
    v_reservation,
    v_bonus_wei,
    0,
    v_bonus_wei;
end;
$function$;

CREATE OR REPLACE FUNCTION public.calculate_reward_x_promotion_for_policy_v3(p_gross_wei numeric, p_policy text)
 RETURNS TABLE(base_amount_wei numeric, promotion_amount_wei numeric, promotion_rate_bps integer, promotion_cap_wei numeric)
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
 if p_policy='x-promotion-additive-v2' then
   return query select * from public.calculate_reward_x_promotion_additive_v2(p_gross_wei);
 elsif p_policy='x-promotion-withheld-10pct-v3' then
   return query select * from public.calculate_reward_x_promotion_withheld_v3(p_gross_wei);
 else raise exception 'REWARD_X_PROMOTION_POLICY_UNSUPPORTED'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.calculate_reward_x_promotion_withheld_v3(p_reservation_amount_wei numeric)
 RETURNS TABLE(base_amount_wei numeric, promotion_amount_wei numeric, promotion_rate_bps integer, promotion_cap_wei numeric)
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_gross numeric(78,0); v_x numeric(78,0);
begin
 if p_reservation_amount_wei<=0 or p_reservation_amount_wei<>trunc(p_reservation_amount_wei)
 then raise exception 'REWARD_X_PROMOTION_INVALID_RESERVATION'; end if;
 v_gross:=p_reservation_amount_wei::numeric(78,0);
 v_x:=div(v_gross,10::numeric);
 return query select v_gross-v_x,v_x,1000,v_gross;
end $function$;
CREATE OR REPLACE FUNCTION public.read_effective_mission_reward_funding_v1(p_invite_code text, p_network text)
 RETURNS TABLE(reward_cohort_round_id bigint, reward_funding_allocation_receipt_id bigint, attempt_id bigint, completion_block bigint, completion_tx_index integer, completion_clause_index integer, completion_tx_id text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'reward_admission_bridge'
AS $function$
 SELECT v.reward_cohort_round_id,v.reward_funding_allocation_receipt_id,
   v.attempt_id,v.completion_block,v.completion_tx_index,v.completion_clause_index,v.completion_tx_id
 FROM reward_admission_bridge.mission_effective_reward_funding_v1 v
 WHERE v.invite_code=p_invite_code AND v.network=p_network;
$function$;
\i :candidate_audits
INSERT INTO public.reward_runtime_config(id,reward_x_promotion_shadow_started_at,reward_x_promotion_live_started_at,reward_x_promotion_v3_cutover_at,reward_x_promotion_shadow_enabled,reward_x_promotion_enabled,reward_x_promotion_policy_version)
VALUES(1,'2026-01-01','2026-02-01','2026-04-01',true,true,'x-promotion-withheld-10pct-v3');
INSERT INTO public.invitations(id,invite_code,created_at,inviter_wallet,activation_network,reward_cohort_round_id,reward_funding_allocation_receipt_id) VALUES
('00000000-0000-0000-0000-000000000001','ORIGQA7','2026-03-01','wallet-a','mainnet',125,12),
('00000000-0000-0000-0000-000000000002','RETRYQ7','2026-04-02','wallet-b','mainnet',125,12);
INSERT INTO reward_admission_bridge.mission_retry_attempts_v1(id,invitation_id,network,attempt_no) VALUES
(31,'00000000-0000-0000-0000-000000000002','mainnet',1),
(32,'00000000-0000-0000-0000-000000000002','mainnet',2);
INSERT INTO reward_admission_bridge.mission_retry_settlement_bindings_v1(invitation_id,attempt_id,network,completion_round_id,funding_allocation_receipt_id) VALUES
('00000000-0000-0000-0000-000000000002',31,'mainnet',127,14),
('00000000-0000-0000-0000-000000000002',32,'mainnet',128,15);
INSERT INTO public.reward_queue_entries(id,invite_code,network,recipient_wallet,reserved_amount_wei,reserved_at) VALUES
(1,'ORIGQA7','mainnet','wallet-a',100000000000000000000,'2026-05-01'),
(2,'RETRYQ7','mainnet','wallet-b',100000000000000000000,'2026-05-01');
INSERT INTO public.reward_x_promotion_splits(id,queue_entry_id,invite_code,network,recipient_wallet,reservation_amount_wei,base_amount_wei,promotion_amount_wei,source_reward_cohort_round_id,source_allocation_receipt_id,mode,policy_version,promotion_rate_bps,promotion_cap_wei) VALUES
(1,1,'ORIGQA7','mainnet','wallet-a',100000000000000000000,100000000000000000000,10000000000000000000,125,12,'LIVE','x-promotion-additive-v2',0,10000000000000000000),
(2,2,'RETRYQ7','mainnet','wallet-b',100000000000000000000,90000000000000000000,10000000000000000000,128,15,'LIVE','x-promotion-withheld-10pct-v3',1000,100000000000000000000);
INSERT INTO public.reward_x_promotion_obligations(id,split_id,invite_code,network,recipient_wallet,promotion_amount_wei,source_reward_cohort_round_id,source_allocation_receipt_id,policy_version,financial_state)
SELECT id,id,invite_code,network,recipient_wallet,promotion_amount_wei,source_reward_cohort_round_id,source_allocation_receipt_id,policy_version,'RESERVED' FROM public.reward_x_promotion_splits;
DO $test$ BEGIN
 IF (public.read_reward_x_promotion_shadow_audit('mainnet')->>'ok') IS DISTINCT FROM 'true' OR (public.read_reward_x_promotion_financial_integrity_audit_v1('mainnet')->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'valid original and current retry splits must pass both audits'; END IF;
END; $test$;
-- A wrong older binding must still fail; never forgive missing source proof.
UPDATE public.reward_x_promotion_splits SET source_reward_cohort_round_id=127,source_allocation_receipt_id=14 WHERE invite_code='RETRYQ7';
DO $test$ BEGIN
 IF public.read_reward_x_promotion_shadow_audit('mainnet')->'violations'->>'sourceBinding' IS DISTINCT FROM '1' OR public.read_reward_x_promotion_financial_integrity_audit_v1('mainnet')->'violations'->>'sourceBinding' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'old retry binding must fail'; END IF;
END; $test$;
UPDATE public.reward_x_promotion_splits SET source_reward_cohort_round_id=128,source_allocation_receipt_id=15 WHERE invite_code='RETRYQ7';
DELETE FROM reward_admission_bridge.mission_retry_settlement_bindings_v1 WHERE attempt_id=32;
DO $test$ BEGIN
 IF public.read_reward_x_promotion_shadow_audit('mainnet')->'violations'->>'sourceBinding' IS DISTINCT FROM '1' OR public.read_reward_x_promotion_financial_integrity_audit_v1('mainnet')->'violations'->>'sourceBinding' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'unbound latest retry must fail'; END IF;
 IF (public.read_reward_x_promotion_shadow_audit('testnet')->>'ok') IS DISTINCT FROM 'true' OR (public.read_reward_x_promotion_financial_integrity_audit_v1('testnet')->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'network leakage'; END IF;
END; $test$;
SELECT 'operator-x-canonical-funding-qa-pass' AS result;
