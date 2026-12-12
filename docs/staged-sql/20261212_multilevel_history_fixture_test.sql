-- Run exclusively in the disposable CI database.
CREATE SCHEMA reward_admission_bridge;
CREATE TABLE public.invitations (
  id bigint PRIMARY KEY,invite_code text,activation_network text,invitee_wallet text,
  status text,reward_status text,activation_block bigint,activated_at timestamptz,
  vote_round_id bigint,apps_completed_block bigint,vote_completed_block bigint
);
CREATE TABLE reward_admission_bridge.mission_retry_attempts_v1 (
  invitation_id bigint,network text,invite_code text,dapp_round_id bigint,vote_round_id bigint,
  state text,completed_at timestamptz,entered_at timestamptz,attempt_start_block bigint,
  round_start_block bigint,round_end_block bigint,vote_window_start_block bigint,vote_window_end_block bigint
);
\ir 20261212_multilevel_history_preview_v1.sql
BEGIN;
DO $history$
DECLARE
  wallet constant text:='0x'||repeat('1',40);
  history jsonb;
BEGIN
  INSERT INTO public.invitations VALUES
    (1,'ABC2345','testnet',wallet,'COMPLETED','ELIGIBLE',101,'2026-10-01T00:00:00Z',132,240,310);
  INSERT INTO reward_admission_bridge.mission_retry_attempts_v1 VALUES
    (1,'testnet','ABC2345',131,132,'FINISHED','2026-10-18T00:00:00Z','2026-10-10T00:00:00Z',
      202,200,299,300,399);
  history:=public.multilevel_preview_mission_history_v1('testnet',wallet,'ABC2345',131,132);
  IF history->>'originalBlock' IS DISTINCT FROM '101' OR history->>'retryBlock' IS DISTINCT FROM '202'
     OR history->>'hasPriorSuccess' IS DISTINCT FROM 'false'
     OR public.multilevel_preview_mission_history_v1('mainnet',wallet,'ABC2345',131,132) IS NOT NULL
     OR has_function_privilege('authenticated',
       'public.multilevel_preview_mission_history_v1(text,text,text,bigint,bigint)','EXECUTE')
    THEN RAISE EXCEPTION 'Wrong original mission or access scope'; END IF;
  UPDATE reward_admission_bridge.mission_retry_attempts_v1 SET state='EXPIRED',completed_at=NULL;
  INSERT INTO public.invitations VALUES
    (2,'ABC2346','testnet',wallet,'COMPLETED','PAID',10,'2026-09-01T00:00:00Z',129,20,30);
  history:=public.multilevel_preview_mission_history_v1('testnet',wallet,'ABC2345',131,132);
  IF history->>'retryBlock' IS NOT NULL OR history->>'hasPriorSuccess' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'Retry expiry or prior successful mission ignored'; END IF;
END;
$history$;
ROLLBACK;
