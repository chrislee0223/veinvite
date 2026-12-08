-- Isolated PostgreSQL QA, no production connection or credentials.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA reward_admission_bridge;
CREATE TABLE public.invitations(
 id uuid primary key, invite_code text unique, activation_network text,
 inviter_wallet text default 'inviter', invitee_wallet text default 'invitee',
 eligibility_check_id bigint default 1, status text default 'ACTIVATING',
 reward_status text default 'PENDING', sybil_status text default 'NOT_CHECKED',
 ineligible_at timestamptz, slot_released_at timestamptz,
 vote_round_id bigint, reward_cohort_round_id bigint
);
CREATE TABLE reward_admission_bridge.mission_retry_attempts_v1(
 id bigint primary key, invitation_id uuid, network text, attempt_no int,
 state text, dapp_round_id bigint, vote_round_id bigint
);
CREATE TABLE reward_admission_bridge.mission_two_round_resolution_v1(
 invitation_id uuid, network text,dapp_round_id bigint,complete boolean
);
CREATE TABLE public.reward_queue_entries(network text,invite_code text);
CREATE TABLE public.reward_recovery_settlements(invite_code text);
CREATE TABLE public.reward_reservation_legacy_exclusions(invite_code text);
CREATE FUNCTION public.reward_x_promotion_policy_for_invitation_v3(code text)
 RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN code LIKE 'RETRY%' THEN
 'x-promotion-additive-v2' ELSE 'x-promotion-withheld-10pct-v3' END $$;
INSERT INTO public.invitations(id,invite_code,activation_network,reward_cohort_round_id)
SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,code,network,cohort
FROM (VALUES
 (1,'ORIGINAL','mainnet',127),(2,'RETRYAA','mainnet',125),
 (3,'OLDIDLE','mainnet',120),(4,'NEXTWIN','mainnet',128),
 (5,'OLDATTEMPT','mainnet',127),(6,'CANCELLED','mainnet',127),
 (7,'BLOCKED','mainnet',127),(8,'RESOLVEDNO','mainnet',127),
 (9,'RESERVED','mainnet',127),(10,'CROSSNET','testnet',127),
 (11,'REVIEW','mainnet',127),(12,'OLDRETRY','mainnet',125),
 (13,'RECOVERY','mainnet',127),(14,'EXCLUDED','mainnet',127),
 (15,'RELEASED','mainnet',127),(16,'UNVERIFIED','mainnet',127),
 (17,'RETRYDONE','mainnet',125),(18,'WRONGVOTE','mainnet',127),
 (19,'PAID','mainnet',127),(20,'RETRYEXPIRE','mainnet',124),
 (21,'RETRYFUTURE','mainnet',125),(22,'OLDROUND','mainnet',126)
) v(n,code,network,cohort);
INSERT INTO reward_admission_bridge.mission_retry_attempts_v1
SELECT a.id,i.id,'mainnet',a.attempt_no,a.state,a.dapp_round_id,a.vote_round_id
FROM (VALUES
 (1,'RETRYAA',1,'ACTIVE',127,128),
 (2,'OLDATTEMPT',1,'ACTIVE',127,128),(3,'OLDATTEMPT',2,'ACTIVE',128,129),
 (4,'OLDRETRY',1,'ACTIVE',125,126),(5,'RETRYDONE',1,'ACTIVE',127,128),
 (6,'RETRYEXPIRE',1,'EXPIRED',127,128),(7,'RETRYFUTURE',1,'ACTIVE',128,129)
) a(id,code,attempt_no,state,dapp_round_id,vote_round_id)
JOIN public.invitations i ON i.invite_code=a.code;
UPDATE public.invitations SET status='CANCELLED',reward_status='FORFEITED' WHERE invite_code='CANCELLED';
UPDATE public.invitations SET sybil_status='BLOCKED' WHERE invite_code='BLOCKED';
UPDATE public.invitations SET status='UNDER_REVIEW',sybil_status='REVIEW' WHERE invite_code='REVIEW';
UPDATE public.invitations SET status='COMPLETED',reward_status='ELIGIBLE',sybil_status='CLEAR',vote_round_id=128 WHERE invite_code='RETRYDONE';
UPDATE public.invitations SET status='COMPLETED',reward_status='ELIGIBLE',vote_round_id=127 WHERE invite_code='WRONGVOTE';
UPDATE public.invitations SET status='COMPLETED',reward_status='PAID' WHERE invite_code='PAID';
UPDATE public.invitations SET slot_released_at=now() WHERE invite_code='RELEASED';
UPDATE public.invitations SET eligibility_check_id=null WHERE invite_code='UNVERIFIED';
INSERT INTO reward_admission_bridge.mission_two_round_resolution_v1
SELECT id,'mainnet',127,false FROM public.invitations WHERE invite_code='RESOLVEDNO';
INSERT INTO public.reward_queue_entries VALUES('mainnet','RESERVED');
INSERT INTO public.reward_recovery_settlements VALUES('RECOVERY');
INSERT INTO public.reward_reservation_legacy_exclusions VALUES('EXCLUDED');
