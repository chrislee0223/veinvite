\set ON_ERROR_STOP on
-- Disposable CI fixture only; all codes, wallets, blocks and money are synthetic.
BEGIN;
\ir ../../docs/staged-sql/mission_two_round_expiry_draft.sql
\ir ../../docs/staged-sql/mission_two_round_retry_event_bounds_draft.sql
\ir ../../docs/staged-sql/mission_two_round_completion_funding_draft.sql
\ir ../../docs/staged-sql/mission_two_round_original_admission_draft.sql
\ir ../../docs/staged-sql/rolling_immediate_reward_membership_v2.sql
\i :rolling_authority_functions
SELECT set_config('veinvite.qa_legacy', :'legacy', false);
DO $disabled$
BEGIN
 IF public.read_vote_window_immediate_mode_v1('mainnet')->>'rollingFromVoteRoundId' IS NOT NULL
 THEN RAISE EXCEPTION 'rolling policy unexpectedly active'; END IF;
 IF public.commit_reward_vote_window_rolling_v2('FLEXQ88','mainnet',100000000000000000000,clock_timestamp(),7200)->>'mode'<>'DISABLED'
 THEN RAISE EXCEPTION 'disabled rolling writer allowed'; END IF;
END $disabled$;
UPDATE reward_admission_bridge.vote_window_immediate_settings SET enabled=true,rolling_from_vote_round_id=126 WHERE id=1;
SAVEPOINT original_completion_test;
DO $original$
DECLARE
 code constant text:='FLEXQ88';
 app constant text:='0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e';
 wallet constant text:='0x8888888888888888888888888888888888888888';
 inviter constant text:='0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
 uid constant uuid:='00000000-0000-0000-0000-000000000098';
 unit numeric:=1000000000000000000; t timestamptz:=clock_timestamp()-interval '1 day';
 events jsonb; r jsonb; q public.reward_queue_entries%rowtype; claimrow record;
 checks jsonb:='["HISTORICAL_CHAIN","FUNDING_CHAIN","MISSION_BEHAVIOR","SECURITY_IDENTITY","VEPASSPORT","CHAIN_FINALITY"]';
 expected_gross numeric; receipt bigint;
BEGIN
 expected_gross:=CASE WHEN current_setting('veinvite.qa_legacy')='1' THEN 45*unit ELSE 50*unit END;
 SELECT id INTO receipt FROM public.vebetter_round_allocations WHERE network='mainnet' AND vebetter_round_id=129;
 INSERT INTO public.vebetter_round_allocations(network,app_id,vebetter_round_id,claim_block_number,observed_at,rewards_allocation_amount_wei)
 VALUES('mainnet',app,130,6000,now()-interval '2 days',100*unit),
       ('mainnet',app,131,7000,now()-interval '2 days',100*unit);
 INSERT INTO public.invitations(id,invite_code,activation_network,reward_cohort_round_id,status,reward_status,sybil_status,invitee_wallet,eligibility_check_id,activated_at,activation_block,inviter_wallet,reward_funding_allocation_receipt_id,created_at)
 VALUES(uid,code,'mainnet',130,'ACTIVATING','PENDING','NOT_CHECKED',wallet,98,t,5000,inviter,receipt,
 CASE WHEN current_setting('veinvite.qa_legacy')='1' THEN now()-interval '60 days' ELSE now()-interval '7 days' END);
 INSERT INTO public.eligibility_check_events(id,invite_code,wallet_address,network,outcome,entry_class,checked_block)
 VALUES(98,code,wallet,'mainnet','ELIGIBLE','NEW',4990);
 UPDATE reward_admission_bridge.mission_auto_reset_settings_v1 SET enabled=true,two_round_policy_enabled=true WHERE id=1;
 events:=jsonb_build_array(
 jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('1',64),'amount_wei','1','tx_id','0x'||repeat('1',64),'block_number',5100,'tx_index',0,'clause_index',0,'block_timestamp',t),
 jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('2',64),'amount_wei','1','tx_id','0x'||repeat('2',64),'block_number',5200,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '1 minute'),
 jsonb_build_object('event_type','VOT3_CONVERSION','amount_wei','1','tx_id','0x'||repeat('3',64),'block_number',5300,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '2 minutes'),
 jsonb_build_object('event_type','ALLOCATION_VOTE','vote_round_id',131,'tx_id','0x'||repeat('5',64),'block_number',6001,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '3 minutes'),
 jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('4',64),'amount_wei','1','tx_id','0x'||repeat('4',64),'block_number',6100,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '4 minutes'));
 INSERT INTO public.invite_impact_events(invite_code,network,wallet_address,event_type,tx_id,block_number,block_timestamp,app_id,vote_round_id,amount_wei,tx_index,clause_index)
 SELECT code,'mainnet',wallet,x.event_type,x.tx_id,x.block_number,x.block_timestamp,x.app_id,x.vote_round_id,x.amount_wei,x.tx_index,x.clause_index
 FROM jsonb_to_recordset(events) AS x(event_type text,tx_id text,block_number bigint,block_timestamp timestamptz,app_id text,vote_round_id bigint,amount_wei text,tx_index bigint,clause_index bigint);
 UPDATE public.invitations SET apps_completed=3,rewards_received=3,apps_completed_block=6100,apps_completed_at=t+interval '4 minutes',
 vot3_converted=true,vot3_converted_at=t+interval '2 minutes',vot3_converted_block=5300,vot3_conversion_tx_id='0x'||repeat('3',64),vot3_conversion_amount_wei='1',
 vote_completed=true,vote_completed_at=t+interval '3 minutes',vote_completed_block=6001,vote_round_id=131,
 impact_sync_complete_at=clock_timestamp(),impact_last_synced_block=7200,
 identity_link_status='NO_KNOWN_LINK',identity_link_checked_at=clock_timestamp(),identity_link_policy_version='security_client_v2',
 identity_link_evidence='{"observedClientCount":1}',sybil_status='CLEAR',sybil_checked_at=clock_timestamp()
 WHERE invite_code=code;
 BEGIN
 UPDATE public.invitations SET status='COMPLETED' WHERE invite_code=code;
 RAISE EXCEPTION 'ORIGINAL_COMPLETION_WITHOUT_PROOF';
 EXCEPTION WHEN raise_exception THEN
 IF SQLERRM<>'ORIGINAL_MISSION_FINALIZED_PROOF_REQUIRED' THEN RAISE; END IF;
 END;
 SELECT public.record_mission_two_round_resolution_v1('mainnet',code,130,5000,5999,6000,6999,7200,events) INTO r;
 IF r->>'recorded' IS DISTINCT FROM 'true' OR r->>'complete' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'original complete resolution: %',r; END IF;
 UPDATE public.invitations SET status='COMPLETED' WHERE invite_code=code;
 IF NOT EXISTS(SELECT 1 FROM public.invitations WHERE invite_code=code AND status='COMPLETED' AND reward_status='ELIGIBLE' AND apps_completed_block=6100 AND vote_completed_block=6001)
 THEN RAISE EXCEPTION 'original late-third admission failed'; END IF;
 INSERT INTO public.sybil_v2_referral_assessments(invite_code,network,state,revision,evidence_cutoff_block,assessed_at,evidence_summary,completed_checks,required_checks,risk_score,policy_version,analyzer_version,reason_codes,source)
 VALUES(code,'mainnet','CLEAR',5,6001,clock_timestamp(),'{}',checks,checks,0,'fixture-policy','fixture-analyzer','[]','SYSTEM');
 SELECT public.issue_sybil_v2_reward_clearance(code,5) INTO r;
 IF r->>'issued' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'original stale clearance approved: %',r; END IF;
 UPDATE public.sybil_v2_referral_assessments SET evidence_cutoff_block=7200 WHERE invite_code=code;
 SELECT public.issue_sybil_v2_reward_clearance(code,5) INTO r;
 IF r->>'issued' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'original fresh clearance: %',r; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.read_reward_vote_round_candidates_v1('mainnet',131) c WHERE c.invite_code=code AND c.completion_block=6100)
 THEN RAISE EXCEPTION 'original candidate completion wrong'; END IF;
 UPDATE public.vote_reconcile_scan_checkpoints SET last_scanned_block=7200 WHERE network='mainnet';
 -- Another already accepted current-window original participant is not yet done.
 -- Its protected share must not be paid to the first winner.
 INSERT INTO public.invitations(id,invite_code,activation_network,reward_cohort_round_id,
 status,reward_status,sybil_status,invitee_wallet,eligibility_check_id,activated_at,
 activation_block,inviter_wallet,reward_funding_allocation_receipt_id,created_at)
 VALUES('00000000-0000-0000-0000-000000000097','PEERQA7','mainnet',130,
 'ACTIVATING','PENDING','NOT_CHECKED','0x9999999999999999999999999999999999999999',97,t,5001,
 '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
 (SELECT id FROM public.vebetter_round_allocations WHERE vebetter_round_id=129 AND network='mainnet'),
 clock_timestamp());
 INSERT INTO public.eligibility_check_events(id,invite_code,wallet_address,network,outcome,entry_class,checked_block)
 VALUES(97,'PEERQA7','0x9999999999999999999999999999999999999999','mainnet','ELIGIBLE','NEW',5001);
 IF (SELECT count(*) FROM reward_admission_bridge.read_live_vote_window_members_v2('mainnet',131))<>2
 THEN RAISE EXCEPTION 'rolling membership does not contain both current window members'; END IF;
 UPDATE public.vebetter_round_allocations SET observed_at=clock_timestamp()
 WHERE network='mainnet' AND vebetter_round_id=131;
 -- Old round-close logic would still require a grace period; the new
 -- authority must make the verified completion claimable now.
 SELECT public.commit_reward_vote_round_close_batch_v1(code,'mainnet',100*unit,clock_timestamp(),7200) INTO r;
 IF r->>'reason' IS DISTINCT FROM 'WAIT_FOR_OFFICIAL_ROUND_CLOSE'
 THEN RAISE EXCEPTION 'round-close comparison failed: %',r; END IF;
 SELECT public.commit_reward_vote_window_rolling_v2(code,'mainnet',100*unit,clock_timestamp(),7200) INTO r;
 IF r->>'mode' IS DISTINCT FROM 'IMMEDIATE_RESERVED' OR r->>'count' IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'rolling immediate reservation: %',r; END IF;
 IF reward_admission_bridge.read_rolling_window_protected_wei_v2('mainnet','PEERQA7') IS DISTINCT FROM expected_gross
 THEN RAISE EXCEPTION 'pending member protection incorrect'; END IF;
 IF (SELECT participant_count FROM reward_admission_bridge.vote_window_rolling_quotes_v2
 WHERE network='mainnet' AND vote_round_id=131)<>2
 THEN RAISE EXCEPTION 'wrong immutable quote cohort'; END IF;
 IF public.read_outstanding_reward_liability('mainnet',app)::numeric<>100*unit
 THEN RAISE EXCEPTION 'base+X+pending protection accounting mismatch: %',public.read_outstanding_reward_liability('mainnet',app); END IF;
 SELECT public.commit_reward_vote_window_rolling_v2(code,'mainnet',100*unit,clock_timestamp(),7200) INTO r;
 IF r->>'mode' IS DISTINCT FROM 'ALREADY_RESERVED' THEN RAISE EXCEPTION 'rolling replay: %',r; END IF;
 IF (SELECT count(*) FROM public.reward_queue_entries WHERE invite_code=code)<>1
 THEN RAISE EXCEPTION 'duplicate queue record'; END IF;
 IF EXISTS(SELECT 1 FROM public.reward_payouts WHERE invite_code=code)
 THEN RAISE EXCEPTION 'reservation attempted automatic payment'; END IF;
 SELECT * INTO q FROM public.reward_queue_entries WHERE invite_code=code;
 IF q.reservation_completion_block IS DISTINCT FROM 6100::bigint OR q.reserved_amount_wei IS DISTINCT FROM expected_gross THEN RAISE EXCEPTION 'original amount or completion wrong'; END IF;
 SELECT * INTO claimrow FROM public.request_reward_claim(code,inviter);
 IF claimrow.status IS DISTINCT FROM 'QUEUED' THEN RAISE EXCEPTION 'original claim failed'; END IF;
END;
$original$;
ROLLBACK TO original_completion_test;
SELECT 'original-two-round-late-completion-qa-pass' AS result;

DO $flex$
DECLARE
 code constant text:='FLEXQA7';
 app constant text:='0x29acc8863cf2ab7a82d16c62d61ca84b6650cede4c4fd69073148c875349021e';
 wallet constant text:='0x7777777777777777777777777777777777777777';
 inviter constant text:='0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
 uid constant uuid:='00000000-0000-0000-0000-000000000099';
 unit numeric:=1000000000000000000;
 t timestamptz:=clock_timestamp()-interval '1 day';
 events jsonb; r jsonb; progress jsonb; f record; q public.reward_queue_entries%rowtype;
 checks jsonb:='["HISTORICAL_CHAIN","FUNDING_CHAIN","MISSION_BEHAVIOR","SECURITY_IDENTITY","VEPASSPORT","CHAIN_FINALITY"]';
 expected_gross numeric; receipt bigint; claimrow record;
BEGIN
 expected_gross:=CASE WHEN current_setting('veinvite.qa_legacy')='1' THEN 45*unit ELSE 50*unit END;
 INSERT INTO public.invitations(id,invite_code,activation_network,reward_cohort_round_id,
   status,reward_status,sybil_status,invitee_wallet,eligibility_check_id,activated_at,
   activation_block,inviter_wallet,reward_funding_allocation_receipt_id,created_at)
 VALUES(uid,code,'mainnet',128,'ACTIVATING','PENDING','NOT_CHECKED',wallet,99,t,
   3000,inviter,(SELECT id FROM public.vebetter_round_allocations WHERE vebetter_round_id=127 AND network='mainnet'),
   CASE WHEN current_setting('veinvite.qa_legacy')='1' THEN now()-interval '60 days' ELSE now()-interval '7 days' END);
 INSERT INTO public.eligibility_check_events(id,invite_code,wallet_address,network,outcome,entry_class,checked_block)
 VALUES(99,code,wallet,'mainnet','ELIGIBLE','NEW',2990);
 UPDATE reward_admission_bridge.mission_auto_reset_settings_v1 SET enabled=true,two_round_policy_enabled=true WHERE id=1;
 -- Original mission: two dApps + conversion + vote, but no third dApp.
 events:=jsonb_build_array(
   jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('a',64),'amount_wei','1','tx_id','0x'||repeat('a',64),'block_number',3100,'tx_index',0,'clause_index',0,'block_timestamp',t),
   jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('b',64),'amount_wei','1','tx_id','0x'||repeat('b',64),'block_number',3200,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '1 minute'),
   jsonb_build_object('event_type','VOT3_CONVERSION','amount_wei','1','tx_id','0x'||repeat('c',64),'block_number',3300,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '2 minutes'),
   jsonb_build_object('event_type','ALLOCATION_VOTE','vote_round_id',129,'tx_id','0x'||repeat('d',64),'block_number',4001,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '3 minutes'));
 INSERT INTO public.invite_impact_events(invite_code,network,wallet_address,event_type,tx_id,block_number,block_timestamp,app_id,vote_round_id,amount_wei,tx_index,clause_index)
 SELECT code,'mainnet',wallet,x.event_type,x.tx_id,x.block_number,x.block_timestamp,x.app_id,x.vote_round_id,x.amount_wei,x.tx_index,x.clause_index
 FROM jsonb_to_recordset(events) AS x(event_type text,tx_id text,block_number bigint,block_timestamp timestamptz,app_id text,vote_round_id bigint,amount_wei text,tx_index bigint,clause_index bigint);
 UPDATE public.invitations SET apps_completed=2,rewards_received=2,vot3_converted=true,
  vot3_converted_at=t+interval '2 minutes',vot3_converted_block=3300,vot3_conversion_tx_id='0x'||repeat('c',64),vot3_conversion_amount_wei='1',
  vote_completed=true,vote_completed_at=t+interval '3 minutes',vote_completed_block=4001,vote_round_id=129
 WHERE invite_code=code;
 IF NOT EXISTS(SELECT 1 FROM public.invitations WHERE invite_code=code AND vote_completed=true AND reward_status='PENDING')
 THEN RAISE EXCEPTION 'original partial vote fixture invalid'; END IF;
 SELECT public.commit_invitation_mission_auto_reset_v1(code,'mainnet',130,130,5000,5999,4999,5100) INTO r;
 IF r->>'reason' IS DISTINCT FROM 'FULL_WINDOW_PROOF_REQUIRED' THEN RAISE EXCEPTION 'reset without proof: %',r; END IF;
 SELECT public.record_mission_two_round_resolution_v1('mainnet',code,128,3000,3999,4000,4999,5000,events) INTO r;
 IF r->>'reason' IS DISTINCT FROM 'WINDOW_NOT_FINALIZED' THEN RAISE EXCEPTION 'unfinalized expiry accepted: %',r; END IF;
 SELECT public.record_mission_two_round_resolution_v1('mainnet',code,128,3000,3999,4000,4999,5100,events) INTO r;
 IF r->>'recorded' IS DISTINCT FROM 'true' OR r->>'complete' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'original expiry proof: %',r; END IF;
 SELECT public.commit_invitation_mission_auto_reset_v1(code,'mainnet',130,130,5000,5999,4999,5100) INTO r;
 IF r->>'started' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'flex reset: %',r; END IF;
 IF NOT EXISTS(SELECT 1 FROM reward_admission_bridge.mission_two_round_reset_snapshot_v1 s
   JOIN reward_admission_bridge.mission_retry_attempts_v1 a ON a.id=s.attempt_id
   WHERE a.invite_code=code AND s.old_vote->>'vote_completed_block'='4001')
 OR (SELECT count(*) FROM public.invite_impact_events WHERE invite_code=code)<>4
 OR NOT EXISTS(SELECT 1 FROM public.invitations WHERE invite_code=code AND NOT vote_completed AND reward_status='PENDING' AND slot_released_at IS NULL)
 THEN RAISE EXCEPTION 'original partial vote history or slot lost'; END IF;
 events:=jsonb_build_array(
   jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('1',64),'amount_wei','1','tx_id','0x'||repeat('1',64),'block_number',5100,'tx_index',0,'clause_index',0,'block_timestamp',t),
   jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('2',64),'amount_wei','1','tx_id','0x'||repeat('2',64),'block_number',5200,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '1 minute'),
   jsonb_build_object('event_type','VOT3_CONVERSION','amount_wei','1','tx_id','0x'||repeat('3',64),'block_number',5300,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '2 minutes'));
 events:=events||jsonb_build_array(
   jsonb_build_object('event_type','ALLOCATION_VOTE','vote_round_id',131,'tx_id','0x'||repeat('5',64),'block_number',6001,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '3 minutes'));
 SELECT public.record_mission_auto_reset_progress_v1('mainnet',code,1,130,5000,5999,6000,6999,6050,events) INTO r;
 IF r->>'recorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'partial proof: %',r; END IF;
 SELECT public.read_mission_auto_reset_progress_v1('mainnet',ARRAY[code]) INTO progress;
 IF progress->0->>'appsCompleted' IS DISTINCT FROM '2' OR progress->0->>'voteObserved' IS DISTINCT FROM 'true'
 OR progress->0->>'voteCompleted' IS DISTINCT FROM 'false' OR progress->0->>'completionRoundId' IS NOT NULL
 THEN RAISE EXCEPTION 'partial mission wrongly complete: %',progress; END IF;
 SELECT public.bind_mission_retry_completion_v1('mainnet',code,1) INTO r;
 IF r->>'bound' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'partial binding: %',r; END IF;
 BEGIN
   PERFORM public.record_mission_auto_reset_progress_v1('mainnet',code,1,130,5000,5999,6000,6999,7200,
      jsonb_build_array(jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('4',64),'amount_wei','1','tx_id','0x'||repeat('4',64),'block_number',7000,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '4 minutes')));
   RAISE EXCEPTION 'N_PLUS_TWO_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'MISSION_ATTEMPT_SCAN_EVENT_INVALID' THEN RAISE; END IF;
 END;
 events:=events||jsonb_build_array(
   jsonb_build_object('event_type','DAPP_REWARD','app_id','0x'||repeat('4',64),'amount_wei','1','tx_id','0x'||repeat('4',64),'block_number',6100,'tx_index',0,'clause_index',0,'block_timestamp',t+interval '4 minutes'));
 SELECT public.record_mission_auto_reset_progress_v1('mainnet',code,1,130,5000,5999,6000,6999,7200,events) INTO r;
 IF r->>'recorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'late third app: %',r; END IF;
 SELECT public.record_mission_auto_reset_progress_v1('mainnet',code,1,130,5000,5999,6000,6999,7200,events) INTO r;
 IF r->>'recorded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'retry replay: %',r; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.read_mission_retry_behavior_patterns_v1('mainnet') p WHERE p.invite_code=code AND p.attempt_no=1 AND cardinality(p.app_sequence)=3 AND cardinality(p.reward_intervals_seconds)=2)
 THEN RAISE EXCEPTION 'N+1 third dApp missing from actual Sybil behavior evidence'; END IF;
 SELECT public.record_mission_two_round_resolution_v1('mainnet',code,130,5000,5999,6000,6999,7200,events) INTO r;
 IF r->>'recorded' IS DISTINCT FROM 'true' OR r->>'complete' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'completed resolution: %',r; END IF;
 INSERT INTO public.vebetter_round_allocations(network,app_id,vebetter_round_id,claim_block_number,observed_at,rewards_allocation_amount_wei)
 VALUES('mainnet',app,130,6000,now()-interval '2 days',100*unit),
       ('mainnet',app,131,7000,now()-interval '2 days',100*unit);
 SELECT id INTO receipt FROM public.vebetter_round_allocations WHERE network='mainnet' AND vebetter_round_id=130;
 SELECT public.bind_mission_retry_completion_v1('mainnet',code,1) INTO r;
 IF r->>'bound' IS DISTINCT FROM 'true' OR r->>'completionRoundId' IS DISTINCT FROM '131'
 THEN RAISE EXCEPTION 'completion binding: %',r; END IF;
 SELECT * INTO f FROM public.read_effective_mission_reward_funding_v1(code,'mainnet');
 IF f.completion_block IS DISTINCT FROM 6100::bigint OR f.reward_cohort_round_id IS DISTINCT FROM 131::bigint
   OR f.reward_funding_allocation_receipt_id IS DISTINCT FROM receipt
 THEN RAISE EXCEPTION 'wrong final event/funding: %',f; END IF;
 SELECT public.publish_mission_retry_completion_checkpoint_v1('mainnet',code,1) INTO r;
 IF r->>'published' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'publish: %',r; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.invitations i WHERE i.invite_code=code AND i.apps_completed_block=6100
    AND i.vote_completed_block=6001 AND i.vote_round_id=131 AND i.reward_status='PENDING')
 THEN RAISE EXCEPTION 'actual vote/third app identity lost'; END IF;
 UPDATE public.invitations SET identity_link_status='NO_KNOWN_LINK',identity_link_checked_at=clock_timestamp(),
   identity_link_policy_version='security_client_v2',identity_link_evidence='{"observedClientCount":1}' WHERE invite_code=code;
 INSERT INTO public.sybil_v2_referral_assessments(invite_code,network,state,revision,evidence_cutoff_block,assessed_at,
  evidence_summary,completed_checks,required_checks,risk_score,policy_version,analyzer_version,reason_codes,source)
 VALUES(code,'mainnet','CLEAR',5,6001,clock_timestamp(),'{"missionRetryAttemptNo":1,"missionRetryCompletionBlock":6100}',
   checks,checks,0,'fixture-policy','fixture-analyzer','[]','SYSTEM');
 SELECT public.authorize_mission_retry_eligibility_v1('mainnet',code,5) INTO r;
 IF r->>'reason' IS DISTINCT FROM 'CURRENT_CLEAR_ASSESSMENT_REQUIRED' THEN RAISE EXCEPTION 'old cutoff approved: %',r; END IF;
 UPDATE public.sybil_v2_referral_assessments SET evidence_cutoff_block=7200 WHERE invite_code=code;
 SELECT public.authorize_mission_retry_eligibility_v1('mainnet',code,5) INTO r;
 IF r->>'eligible' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'fresh eligibility failed: %',r; END IF;
 SELECT public.issue_sybil_v2_reward_clearance(code,5) INTO r;
 IF r->>'issued' IS DISTINCT FROM 'true' OR r->>'verdict' IS DISTINCT FROM 'CLEAR' THEN RAISE EXCEPTION 'clearance: %',r; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.read_reward_vote_round_candidates_v1('mainnet',131) c
   WHERE c.invite_code=code AND c.completion_block=6100 AND c.reward_cohort_round_id=131)
 THEN RAISE EXCEPTION 'late completion missing from candidates'; END IF;
 UPDATE public.vote_reconcile_scan_checkpoints SET last_scanned_block=7200 WHERE network='mainnet';
 -- Another already accepted current-window original participant is not yet done.
 -- Its protected share must not be paid to the first winner.
 INSERT INTO public.invitations(id,invite_code,activation_network,reward_cohort_round_id,
 status,reward_status,sybil_status,invitee_wallet,eligibility_check_id,activated_at,
 activation_block,inviter_wallet,reward_funding_allocation_receipt_id,created_at)
 VALUES('00000000-0000-0000-0000-000000000097','PEERQA7','mainnet',130,
 'ACTIVATING','PENDING','NOT_CHECKED','0x9999999999999999999999999999999999999999',97,t,5001,
 '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
 (SELECT id FROM public.vebetter_round_allocations WHERE vebetter_round_id=129 AND network='mainnet'),
 clock_timestamp());
 INSERT INTO public.eligibility_check_events(id,invite_code,wallet_address,network,outcome,entry_class,checked_block)
 VALUES(97,'PEERQA7','0x9999999999999999999999999999999999999999','mainnet','ELIGIBLE','NEW',5001);
 IF (SELECT count(*) FROM reward_admission_bridge.read_live_vote_window_members_v2('mainnet',131))<>2
 THEN RAISE EXCEPTION 'rolling membership does not contain both current window members'; END IF;
 UPDATE public.vebetter_round_allocations SET observed_at=clock_timestamp()
 WHERE network='mainnet' AND vebetter_round_id=131;
 -- Old round-close logic would still require a grace period; the new
 -- authority must make the verified completion claimable now.
 SELECT public.commit_reward_vote_round_close_batch_v1(code,'mainnet',100*unit,clock_timestamp(),7200) INTO r;
 IF r->>'reason' IS DISTINCT FROM 'WAIT_FOR_OFFICIAL_ROUND_CLOSE'
 THEN RAISE EXCEPTION 'round-close comparison failed: %',r; END IF;
 SELECT public.commit_reward_vote_window_rolling_v2(code,'mainnet',100*unit,clock_timestamp(),7200) INTO r;
 IF r->>'mode' IS DISTINCT FROM 'IMMEDIATE_RESERVED' OR r->>'count' IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'rolling immediate reservation: %',r; END IF;
 IF reward_admission_bridge.read_rolling_window_protected_wei_v2('mainnet','PEERQA7') IS DISTINCT FROM expected_gross
 THEN RAISE EXCEPTION 'pending member protection incorrect'; END IF;
 IF (SELECT participant_count FROM reward_admission_bridge.vote_window_rolling_quotes_v2
 WHERE network='mainnet' AND vote_round_id=131)<>2
 THEN RAISE EXCEPTION 'wrong immutable quote cohort'; END IF;
 IF public.read_outstanding_reward_liability('mainnet',app)::numeric<>100*unit
 THEN RAISE EXCEPTION 'base+X+pending protection accounting mismatch: %',public.read_outstanding_reward_liability('mainnet',app); END IF;
 SELECT public.commit_reward_vote_window_rolling_v2(code,'mainnet',100*unit,clock_timestamp(),7200) INTO r;
 IF r->>'mode' IS DISTINCT FROM 'ALREADY_RESERVED' THEN RAISE EXCEPTION 'rolling replay: %',r; END IF;
 IF (SELECT count(*) FROM public.reward_queue_entries WHERE invite_code=code)<>1
 THEN RAISE EXCEPTION 'duplicate queue record'; END IF;
 IF EXISTS(SELECT 1 FROM public.reward_payouts WHERE invite_code=code)
 THEN RAISE EXCEPTION 'reservation attempted automatic payment'; END IF;
 SELECT * INTO q FROM public.reward_queue_entries WHERE invite_code=code;
 IF q.reservation_completion_block IS DISTINCT FROM 6100::bigint OR q.reserved_amount_wei IS DISTINCT FROM expected_gross
   OR q.status IS DISTINCT FROM 'AWAITING_CLAIM' THEN RAISE EXCEPTION 'late reward queue incorrect'; END IF;
 SELECT * INTO claimrow FROM public.request_reward_claim(code,inviter);
 IF claimrow.status IS DISTINCT FROM 'QUEUED' THEN RAISE EXCEPTION 'claim failed'; END IF;
 IF public.read_reward_batch_transfer_amount_wei_v1(code) IS DISTINCT FROM 45*unit THEN RAISE EXCEPTION 'wrong base transfer'; END IF;
END;
$flex$;
SELECT 'mission-flexible-two-round-financial-qa-pass' AS result;
ROLLBACK;
