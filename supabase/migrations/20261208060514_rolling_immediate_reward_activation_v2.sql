BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='40s';
DO $activate$
DECLARE o public.reward_pool_observations%rowtype; b bigint; cfg reward_admission_bridge.vote_window_immediate_settings%rowtype;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_emergency_reward_pause',0));
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_reward_reservation_mainnet',0));
 SELECT * INTO cfg FROM reward_admission_bridge.vote_window_immediate_settings WHERE id=1 FOR UPDATE;
 IF cfg.id IS NULL OR NOT cfg.enabled OR cfg.first_vote_round_id<>125 OR cfg.last_vote_round_id<>125 OR cfg.rolling_from_vote_round_id IS NOT NULL THEN RAISE EXCEPTION 'activation settings drift or another task already activated'; END IF;
 IF md5(pg_get_functiondef('public.commit_reward_vote_window_rolling_v2(text,text,numeric,timestamptz,bigint)'::regprocedure))<>'97e2b63b138151f853487ece5a3fd671' OR md5(pg_get_functiondef('public.guard_vote_round_close_single_reservation_v1()'::regprocedure))<>'8eaeb704692fcf96e2bacdbb64e0ea44' OR md5(pg_get_functiondef('public.commit_reward_reservation(text,text,numeric,numeric,numeric,text,bigint,bigint,jsonb)'::regprocedure))<>'4f7f15e7d60e7b67d90c83d6aca4241b' THEN RAISE EXCEPTION 'financial authority drift'; END IF;
 IF NOT EXISTS(SELECT 1 FROM reward_admission_bridge.vote_round_close_settings WHERE id=1 AND enabled AND NOT paused) OR NOT EXISTS(SELECT 1 FROM public.reward_runtime_config WHERE id=1 AND mainnet_funded_rewards_enabled AND NOT emergency_rewards_paused) THEN RAISE EXCEPTION 'reward runtime closed'; END IF;
 SELECT * INTO o FROM public.reward_pool_observations WHERE network='mainnet' AND app_id='0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e' ORDER BY generated_at DESC LIMIT 1;
 IF o.id IS NULL OR o.generated_at<clock_timestamp()-interval '120 seconds' OR o.observed_pool_balance_wei<=0 THEN RAISE EXCEPTION 'stale pool observation'; END IF;
 SELECT last_scanned_block INTO b FROM public.vote_reconcile_scan_checkpoints WHERE network='mainnet' AND updated_at>clock_timestamp()-interval '180 seconds';
 IF b IS NULL THEN RAISE EXCEPTION 'no fresh finalized checkpoint'; END IF;
 IF EXISTS(SELECT 1 FROM public.reward_queue_entries q JOIN public.invitations i USING(invite_code) WHERE q.network='mainnet' AND i.vote_round_id>=126) OR EXISTS(SELECT 1 FROM reward_admission_bridge.holds WHERE network='mainnet' AND status='HELD') THEN RAISE EXCEPTION 'reservation or hold conflict'; END IF;
 IF EXISTS(SELECT 1 FROM reward_admission_bridge.vote_window_rolling_quotes_v2) THEN RAISE EXCEPTION 'unexpected rolling quotes'; END IF;
 UPDATE reward_admission_bridge.vote_window_immediate_settings SET rolling_from_vote_round_id=126 WHERE id=1;
END $activate$;
COMMIT;
