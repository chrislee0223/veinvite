DO $test$
DECLARE members text[]; n bigint;
BEGIN
 SELECT array_agg(invite_code ORDER BY invite_code) INTO members
 FROM reward_admission_bridge.read_live_vote_window_members_v2('mainnet',128);
 IF members IS DISTINCT FROM ARRAY['ORIGINAL','RETRYAA','RETRYDONE','REVIEW']::text[]
 THEN RAISE EXCEPTION 'wrong 128 membership: %',members; END IF;
 SELECT count(*) INTO n
 FROM reward_admission_bridge.read_live_vote_window_members_v2('mainnet',128)
 WHERE legacy_x AND attempt_id IS NOT NULL;
 IF n<>2 THEN RAISE EXCEPTION 'retry/X provenance missing'; END IF;
 SELECT array_agg(invite_code ORDER BY invite_code) INTO members
 FROM reward_admission_bridge.read_live_vote_window_members_v2('mainnet',129);
 IF members IS DISTINCT FROM ARRAY['NEXTWIN','OLDATTEMPT','RETRYFUTURE']::text[]
 THEN RAISE EXCEPTION 'rolling future membership wrong: %',members; END IF;
 SELECT array_agg(invite_code) INTO members
 FROM reward_admission_bridge.read_live_vote_window_members_v2('testnet',128);
 IF members IS DISTINCT FROM ARRAY['CROSSNET']::text[]
 THEN RAISE EXCEPTION 'network isolation failed'; END IF;
 IF EXISTS(SELECT 1 FROM reward_admission_bridge.read_live_vote_window_members_v2('invalid',128))
 THEN RAISE EXCEPTION 'invalid network allowed'; END IF;
 IF has_function_privilege('anon','reward_admission_bridge.read_live_vote_window_members_v2(text,bigint)','EXECUTE')
 OR has_function_privilege('authenticated','reward_admission_bridge.read_live_vote_window_members_v2(text,bigint)','EXECUTE')
 OR has_function_privilege('service_role','reward_admission_bridge.read_live_vote_window_members_v2(text,bigint)','EXECUTE')
 THEN RAISE EXCEPTION 'private helper exposed'; END IF;
 IF (SELECT count(*) FROM public.reward_queue_entries)<>1
 THEN RAISE EXCEPTION 'membership reader mutated finance'; END IF;
END $test$;
SELECT 'PASS: original/retry/current/future/expired/settled/network/permissions' AS result;
