-- PREVIEW-ONLY DEMO / test. Synthetic testnet wallets, not real users.
-- Requires earlier staging schema and 20261119_*_exact_distribution_guard SQL.
-- Every change rolls back at the end. NEVER execute on production.
BEGIN;
INSERT INTO veinvite_multilevel_staging.round_books(
 network,policy_version,round_id,participant_pool_wei,
 budget_onboarding_wei,budget_active_wei,budget_leader_wei
) VALUES ('testnet','multilevel-v1',992131,1000,600,300,100);
INSERT INTO veinvite_multilevel_staging.verified_events(
 network,policy_version,round_id,event_key,event_kind,actor_wallet,
 first_onboarded_round_id,rewarded_dapp_round_id,proof_version,
 chain_proof_fingerprint,identity_clearance_ref,evidence
) VALUES
('testnet','multilevel-v1',992131,'new_1','ONBOARDING','0x0000000000000000000000000000000000000001',992131,992130,'fixture','cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc','proof-on','{"uplines":[{"wallet":"0x0000000000000000000000000000000000000002","active":true},{"wallet":"0x0000000000000000000000000000000000000003","active":true},{"wallet":"0x0000000000000000000000000000000000000004","active":true},{"wallet":"0x0000000000000000000000000000000000000005","active":true},{"wallet":"0x0000000000000000000000000000000000000006","active":true}]}'),
('testnet','multilevel-v1',992131,'active_1','ACTIVE','0x0000000000000000000000000000000000000007',992129,992131,'fixture','dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd','proof-active','{"uplines":[{"wallet":"0x0000000000000000000000000000000000000002","active":true},{"wallet":"0x0000000000000000000000000000000000000003","active":true},{"wallet":"0x0000000000000000000000000000000000000004","active":true},{"wallet":"0x0000000000000000000000000000000000000005","active":true},{"wallet":"0x0000000000000000000000000000000000000006","active":true}]}');
DO $test$
DECLARE v_rejected boolean:=false; v_status text;
BEGIN

  -- No independent active-upstream proofs => never seal, even with balanced payouts.
  v_rejected:=false;
  BEGIN
    PERFORM public.multilevel_preview_rehearse_settlement_v1('testnet',992131,'{"roundId":992131,"participantPoolWei":"1000","previousCategoryCarryWei":{"onboarding":"0","active":"0","leader":"0"},"budgetByCategoryWei":{"onboarding":"600","active":"300","leader":"100"},"qualifiedEvents":[{"kind":"ONBOARDING","eventId":"new_1","actorWallet":"0x0000000000000000000000000000000000000001","proofId":"proof-on"},{"kind":"ACTIVE","eventId":"active_1","actorWallet":"0x0000000000000000000000000000000000000007","proofId":"proof-active"}],"entitlements":[{"entitlementId":"992131:onboarding:new_1:1:0x0000000000000000000000000000000000000002","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"420","baseClaimWei":"378","xShareHeldWei":"42"},{"entitlementId":"992131:onboarding:new_1:2:0x0000000000000000000000000000000000000003","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"90","baseClaimWei":"81","xShareHeldWei":"9"},{"entitlementId":"992131:onboarding:new_1:3:0x0000000000000000000000000000000000000004","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"48","baseClaimWei":"44","xShareHeldWei":"4"},{"entitlementId":"992131:onboarding:new_1:4:0x0000000000000000000000000000000000000005","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"30","baseClaimWei":"27","xShareHeldWei":"3"},{"entitlementId":"992131:onboarding:new_1:5:0x0000000000000000000000000000000000000006","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"12","baseClaimWei":"11","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:1:0x0000000000000000000000000000000000000002","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"210","baseClaimWei":"189","xShareHeldWei":"21"},{"entitlementId":"992131:active:active_1:2:0x0000000000000000000000000000000000000003","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"45","baseClaimWei":"41","xShareHeldWei":"4"},{"entitlementId":"992131:active:active_1:3:0x0000000000000000000000000000000000000004","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"24","baseClaimWei":"22","xShareHeldWei":"2"},{"entitlementId":"992131:active:active_1:4:0x0000000000000000000000000000000000000005","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"15","baseClaimWei":"14","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:5:0x0000000000000000000000000000000000000006","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"6","baseClaimWei":"6","xShareHeldWei":"0"},{"entitlementId":"992131:leader:direct-onboarding-leader:0:0x0000000000000000000000000000000000000002","category":"leader","eventId":"direct-onboarding-leader","recipientWallet":"0x0000000000000000000000000000000000000002","level":0,"grossWei":"100","baseClaimWei":"90","xShareHeldWei":"10"}],"generalReturnDetails":[],"categoryCarryNextWei":{"onboarding":"0","active":"0","leader":"0"},"grossEntitlementsWei":"1000","generalReturnNextWei":"0"}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_rejected:=SQLERRM LIKE '%MULTILEVEL_UPLINE_ACTIVITY_PROOF_MISMATCH%' OR
      SQLERRM LIKE '%MULTILEVEL_ACTIVE_EVENT_MISSING_ACTIVITY_PROOF%';
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST_FAILED_MISSING_ACTIVE_PROOF'; END IF;
  IF (SELECT lifecycle FROM veinvite_multilevel_staging.round_books WHERE round_id=992131)<>'DRAFT'
     OR (SELECT count(*) FROM veinvite_multilevel_staging.entitlements WHERE round_id=992131)<>0 THEN
    RAISE EXCEPTION 'TEST_FAILED_ACTIVITY_PROOF_PARTIAL_LEDGER';
  END IF;
INSERT INTO veinvite_multilevel_staging.verified_round_activity(network,policy_version,round_id,wallet,chain_proof_fingerprint,review_reference) VALUES
('testnet','multilevel-v1',992131,'0x0000000000000000000000000000000000000002','1111111111111111111111111111111111111111111111111111111111111111','SYNTHETIC-TEST-ONLY-2'),
('testnet','multilevel-v1',992131,'0x0000000000000000000000000000000000000003','2222222222222222222222222222222222222222222222222222222222222222','SYNTHETIC-TEST-ONLY-3'),
('testnet','multilevel-v1',992131,'0x0000000000000000000000000000000000000004','3333333333333333333333333333333333333333333333333333333333333333','SYNTHETIC-TEST-ONLY-4'),
('testnet','multilevel-v1',992131,'0x0000000000000000000000000000000000000005','4444444444444444444444444444444444444444444444444444444444444444','SYNTHETIC-TEST-ONLY-5'),
('testnet','multilevel-v1',992131,'0x0000000000000000000000000000000000000006','5555555555555555555555555555555555555555555555555555555555555555','SYNTHETIC-TEST-ONLY-6'),
('testnet','multilevel-v1',992131,'0x0000000000000000000000000000000000000007','6666666666666666666666666666666666666666666666666666666666666666','SYNTHETIC-TEST-ONLY-7');


  v_rejected:=false;
  BEGIN
    PERFORM public.multilevel_preview_rehearse_settlement_v1('testnet',992131,'{"roundId":992131,"participantPoolWei":"1000","previousCategoryCarryWei":{"onboarding":"0","active":"0","leader":"0"},"budgetByCategoryWei":{"onboarding":"600","active":"300","leader":"100"},"qualifiedEvents":[{"kind":"ONBOARDING","eventId":"new_1","actorWallet":"0x0000000000000000000000000000000000000001","proofId":"proof-on"},{"kind":"ACTIVE","eventId":"active_1","actorWallet":"0x0000000000000000000000000000000000000007","proofId":"proof-active"}],"entitlements":[{"entitlementId":"992131:onboarding:new_1:1:0x0000000000000000000000000000000000000063","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000063","level":1,"grossWei":"420","baseClaimWei":"378","xShareHeldWei":"42"},{"entitlementId":"992131:onboarding:new_1:2:0x0000000000000000000000000000000000000003","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"90","baseClaimWei":"81","xShareHeldWei":"9"},{"entitlementId":"992131:onboarding:new_1:3:0x0000000000000000000000000000000000000004","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"48","baseClaimWei":"44","xShareHeldWei":"4"},{"entitlementId":"992131:onboarding:new_1:4:0x0000000000000000000000000000000000000005","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"30","baseClaimWei":"27","xShareHeldWei":"3"},{"entitlementId":"992131:onboarding:new_1:5:0x0000000000000000000000000000000000000006","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"12","baseClaimWei":"11","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:1:0x0000000000000000000000000000000000000002","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"210","baseClaimWei":"189","xShareHeldWei":"21"},{"entitlementId":"992131:active:active_1:2:0x0000000000000000000000000000000000000003","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"45","baseClaimWei":"41","xShareHeldWei":"4"},{"entitlementId":"992131:active:active_1:3:0x0000000000000000000000000000000000000004","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"24","baseClaimWei":"22","xShareHeldWei":"2"},{"entitlementId":"992131:active:active_1:4:0x0000000000000000000000000000000000000005","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"15","baseClaimWei":"14","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:5:0x0000000000000000000000000000000000000006","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"6","baseClaimWei":"6","xShareHeldWei":"0"},{"entitlementId":"992131:leader:direct-onboarding-leader:0:0x0000000000000000000000000000000000000002","category":"leader","eventId":"direct-onboarding-leader","recipientWallet":"0x0000000000000000000000000000000000000002","level":0,"grossWei":"100","baseClaimWei":"90","xShareHeldWei":"10"}],"generalReturnDetails":[],"categoryCarryNextWei":{"onboarding":"0","active":"0","leader":"0"},"grossEntitlementsWei":"1000","generalReturnNextWei":"0"}'::jsonb);
  EXCEPTION WHEN OTHERS THEN v_rejected:=SQLERRM LIKE '%MULTILEVEL_EXACT_RECIPIENT_OR_WEIGHT_MISMATCH%'; END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST_FAILED_WRONG_WALLET'; END IF;
  IF (SELECT lifecycle FROM veinvite_multilevel_staging.round_books WHERE round_id=992131)<>'DRAFT'
    OR (SELECT count(*) FROM veinvite_multilevel_staging.entitlements WHERE round_id=992131)<>0 THEN
    RAISE EXCEPTION 'TEST_FAILED_PARTIAL_LEDGER_WRONG_WALLET';
  END IF;


  v_rejected:=false;
  BEGIN
    PERFORM public.multilevel_preview_rehearse_settlement_v1('testnet',992131,'{"roundId":992131,"participantPoolWei":"1000","previousCategoryCarryWei":{"onboarding":"0","active":"0","leader":"0"},"budgetByCategoryWei":{"onboarding":"600","active":"300","leader":"100"},"qualifiedEvents":[{"kind":"ONBOARDING","eventId":"new_1","actorWallet":"0x0000000000000000000000000000000000000001","proofId":"proof-on"},{"kind":"ACTIVE","eventId":"active_1","actorWallet":"0x0000000000000000000000000000000000000007","proofId":"proof-active"}],"entitlements":[{"entitlementId":"992131:onboarding:new_1:1:0x0000000000000000000000000000000000000002","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"421","baseClaimWei":"379","xShareHeldWei":"42"},{"entitlementId":"992131:onboarding:new_1:2:0x0000000000000000000000000000000000000003","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"89","baseClaimWei":"81","xShareHeldWei":"8"},{"entitlementId":"992131:onboarding:new_1:3:0x0000000000000000000000000000000000000004","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"48","baseClaimWei":"44","xShareHeldWei":"4"},{"entitlementId":"992131:onboarding:new_1:4:0x0000000000000000000000000000000000000005","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"30","baseClaimWei":"27","xShareHeldWei":"3"},{"entitlementId":"992131:onboarding:new_1:5:0x0000000000000000000000000000000000000006","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"12","baseClaimWei":"11","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:1:0x0000000000000000000000000000000000000002","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"210","baseClaimWei":"189","xShareHeldWei":"21"},{"entitlementId":"992131:active:active_1:2:0x0000000000000000000000000000000000000003","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"45","baseClaimWei":"41","xShareHeldWei":"4"},{"entitlementId":"992131:active:active_1:3:0x0000000000000000000000000000000000000004","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"24","baseClaimWei":"22","xShareHeldWei":"2"},{"entitlementId":"992131:active:active_1:4:0x0000000000000000000000000000000000000005","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"15","baseClaimWei":"14","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:5:0x0000000000000000000000000000000000000006","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"6","baseClaimWei":"6","xShareHeldWei":"0"},{"entitlementId":"992131:leader:direct-onboarding-leader:0:0x0000000000000000000000000000000000000002","category":"leader","eventId":"direct-onboarding-leader","recipientWallet":"0x0000000000000000000000000000000000000002","level":0,"grossWei":"100","baseClaimWei":"90","xShareHeldWei":"10"}],"generalReturnDetails":[],"categoryCarryNextWei":{"onboarding":"0","active":"0","leader":"0"},"grossEntitlementsWei":"1000","generalReturnNextWei":"0"}'::jsonb);
  EXCEPTION WHEN OTHERS THEN v_rejected:=SQLERRM LIKE '%MULTILEVEL_EXACT_RECIPIENT_OR_WEIGHT_MISMATCH%'; END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST_FAILED_WRONG_SPLIT'; END IF;
  IF (SELECT lifecycle FROM veinvite_multilevel_staging.round_books WHERE round_id=992131)<>'DRAFT'
    OR (SELECT count(*) FROM veinvite_multilevel_staging.entitlements WHERE round_id=992131)<>0 THEN
    RAISE EXCEPTION 'TEST_FAILED_PARTIAL_LEDGER_WRONG_SPLIT';
  END IF;


  v_rejected:=false;
  BEGIN
    PERFORM public.multilevel_preview_rehearse_settlement_v1('testnet',992131,'{"roundId":992131,"participantPoolWei":"1000","previousCategoryCarryWei":{"onboarding":"0","active":"0","leader":"0"},"budgetByCategoryWei":{"onboarding":"600","active":"300","leader":"100"},"qualifiedEvents":[{"kind":"ONBOARDING","eventId":"new_1","actorWallet":"0x0000000000000000000000000000000000000001","proofId":"proof-on"}],"entitlements":[{"entitlementId":"992131:onboarding:new_1:1:0x0000000000000000000000000000000000000002","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"420","baseClaimWei":"378","xShareHeldWei":"42"},{"entitlementId":"992131:onboarding:new_1:2:0x0000000000000000000000000000000000000003","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"90","baseClaimWei":"81","xShareHeldWei":"9"},{"entitlementId":"992131:onboarding:new_1:3:0x0000000000000000000000000000000000000004","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"48","baseClaimWei":"44","xShareHeldWei":"4"},{"entitlementId":"992131:onboarding:new_1:4:0x0000000000000000000000000000000000000005","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"30","baseClaimWei":"27","xShareHeldWei":"3"},{"entitlementId":"992131:onboarding:new_1:5:0x0000000000000000000000000000000000000006","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"12","baseClaimWei":"11","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:1:0x0000000000000000000000000000000000000002","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"210","baseClaimWei":"189","xShareHeldWei":"21"},{"entitlementId":"992131:active:active_1:2:0x0000000000000000000000000000000000000003","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"45","baseClaimWei":"41","xShareHeldWei":"4"},{"entitlementId":"992131:active:active_1:3:0x0000000000000000000000000000000000000004","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"24","baseClaimWei":"22","xShareHeldWei":"2"},{"entitlementId":"992131:active:active_1:4:0x0000000000000000000000000000000000000005","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"15","baseClaimWei":"14","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:5:0x0000000000000000000000000000000000000006","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"6","baseClaimWei":"6","xShareHeldWei":"0"},{"entitlementId":"992131:leader:direct-onboarding-leader:0:0x0000000000000000000000000000000000000002","category":"leader","eventId":"direct-onboarding-leader","recipientWallet":"0x0000000000000000000000000000000000000002","level":0,"grossWei":"100","baseClaimWei":"90","xShareHeldWei":"10"}],"generalReturnDetails":[],"categoryCarryNextWei":{"onboarding":"0","active":"0","leader":"0"},"grossEntitlementsWei":"1000","generalReturnNextWei":"0"}'::jsonb);
  EXCEPTION WHEN OTHERS THEN v_rejected:=SQLERRM LIKE '%MULTILEVEL_REHEARSAL_EVENT_SET_COUNT_MISMATCH%'; END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST_FAILED_MISSING_EVENT'; END IF;
  IF (SELECT lifecycle FROM veinvite_multilevel_staging.round_books WHERE round_id=992131)<>'DRAFT'
    OR (SELECT count(*) FROM veinvite_multilevel_staging.entitlements WHERE round_id=992131)<>0 THEN
    RAISE EXCEPTION 'TEST_FAILED_PARTIAL_LEDGER_MISSING_EVENT';
  END IF;


  v_rejected:=false;
  BEGIN
    PERFORM public.multilevel_preview_rehearse_settlement_v1('testnet',992131,'{"roundId":992131,"participantPoolWei":"1000","previousCategoryCarryWei":{"onboarding":"20","active":"0","leader":"0"},"budgetByCategoryWei":{"onboarding":"620","active":"300","leader":"100"},"qualifiedEvents":[{"kind":"ONBOARDING","eventId":"new_1","actorWallet":"0x0000000000000000000000000000000000000001","proofId":"proof-on"},{"kind":"ACTIVE","eventId":"active_1","actorWallet":"0x0000000000000000000000000000000000000007","proofId":"proof-active"}],"entitlements":[{"entitlementId":"992131:onboarding:new_1:1:0x0000000000000000000000000000000000000002","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"420","baseClaimWei":"378","xShareHeldWei":"42"},{"entitlementId":"992131:onboarding:new_1:2:0x0000000000000000000000000000000000000003","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"90","baseClaimWei":"81","xShareHeldWei":"9"},{"entitlementId":"992131:onboarding:new_1:3:0x0000000000000000000000000000000000000004","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"48","baseClaimWei":"44","xShareHeldWei":"4"},{"entitlementId":"992131:onboarding:new_1:4:0x0000000000000000000000000000000000000005","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"30","baseClaimWei":"27","xShareHeldWei":"3"},{"entitlementId":"992131:onboarding:new_1:5:0x0000000000000000000000000000000000000006","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"12","baseClaimWei":"11","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:1:0x0000000000000000000000000000000000000002","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"210","baseClaimWei":"189","xShareHeldWei":"21"},{"entitlementId":"992131:active:active_1:2:0x0000000000000000000000000000000000000003","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"45","baseClaimWei":"41","xShareHeldWei":"4"},{"entitlementId":"992131:active:active_1:3:0x0000000000000000000000000000000000000004","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"24","baseClaimWei":"22","xShareHeldWei":"2"},{"entitlementId":"992131:active:active_1:4:0x0000000000000000000000000000000000000005","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"15","baseClaimWei":"14","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:5:0x0000000000000000000000000000000000000006","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"6","baseClaimWei":"6","xShareHeldWei":"0"},{"entitlementId":"992131:leader:direct-onboarding-leader:0:0x0000000000000000000000000000000000000002","category":"leader","eventId":"direct-onboarding-leader","recipientWallet":"0x0000000000000000000000000000000000000002","level":0,"grossWei":"100","baseClaimWei":"90","xShareHeldWei":"10"}],"generalReturnDetails":[],"categoryCarryNextWei":{"onboarding":"0","active":"0","leader":"0"},"grossEntitlementsWei":"1000","generalReturnNextWei":"0"}'::jsonb);
  EXCEPTION WHEN OTHERS THEN v_rejected:=SQLERRM LIKE '%MULTILEVEL_REHEARSAL_FABRICATED_CARRY%'; END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST_FAILED_FABRICATED_CARRY'; END IF;
  IF (SELECT lifecycle FROM veinvite_multilevel_staging.round_books WHERE round_id=992131)<>'DRAFT'
    OR (SELECT count(*) FROM veinvite_multilevel_staging.entitlements WHERE round_id=992131)<>0 THEN
    RAISE EXCEPTION 'TEST_FAILED_PARTIAL_LEDGER_FABRICATED_CARRY';
  END IF;

  SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992131,'{"roundId":992131,"participantPoolWei":"1000","previousCategoryCarryWei":{"onboarding":"0","active":"0","leader":"0"},"budgetByCategoryWei":{"onboarding":"600","active":"300","leader":"100"},"qualifiedEvents":[{"kind":"ONBOARDING","eventId":"new_1","actorWallet":"0x0000000000000000000000000000000000000001","proofId":"proof-on"},{"kind":"ACTIVE","eventId":"active_1","actorWallet":"0x0000000000000000000000000000000000000007","proofId":"proof-active"}],"entitlements":[{"entitlementId":"992131:onboarding:new_1:1:0x0000000000000000000000000000000000000002","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"420","baseClaimWei":"378","xShareHeldWei":"42"},{"entitlementId":"992131:onboarding:new_1:2:0x0000000000000000000000000000000000000003","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"90","baseClaimWei":"81","xShareHeldWei":"9"},{"entitlementId":"992131:onboarding:new_1:3:0x0000000000000000000000000000000000000004","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"48","baseClaimWei":"44","xShareHeldWei":"4"},{"entitlementId":"992131:onboarding:new_1:4:0x0000000000000000000000000000000000000005","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"30","baseClaimWei":"27","xShareHeldWei":"3"},{"entitlementId":"992131:onboarding:new_1:5:0x0000000000000000000000000000000000000006","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"12","baseClaimWei":"11","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:1:0x0000000000000000000000000000000000000002","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"210","baseClaimWei":"189","xShareHeldWei":"21"},{"entitlementId":"992131:active:active_1:2:0x0000000000000000000000000000000000000003","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"45","baseClaimWei":"41","xShareHeldWei":"4"},{"entitlementId":"992131:active:active_1:3:0x0000000000000000000000000000000000000004","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"24","baseClaimWei":"22","xShareHeldWei":"2"},{"entitlementId":"992131:active:active_1:4:0x0000000000000000000000000000000000000005","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"15","baseClaimWei":"14","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:5:0x0000000000000000000000000000000000000006","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"6","baseClaimWei":"6","xShareHeldWei":"0"},{"entitlementId":"992131:leader:direct-onboarding-leader:0:0x0000000000000000000000000000000000000002","category":"leader","eventId":"direct-onboarding-leader","recipientWallet":"0x0000000000000000000000000000000000000002","level":0,"grossWei":"100","baseClaimWei":"90","xShareHeldWei":"10"}],"generalReturnDetails":[],"categoryCarryNextWei":{"onboarding":"0","active":"0","leader":"0"},"grossEntitlementsWei":"1000","generalReturnNextWei":"0"}'::jsonb)
    INTO v_status;
  IF v_status<>'REHEARSAL_SEALED_NO_PAYOUT' THEN
    RAISE EXCEPTION 'TEST_FAILED_VALID_REHEARSAL';
  END IF;
  SELECT public.multilevel_preview_rehearse_settlement_v1('testnet',992131,'{"roundId":992131,"participantPoolWei":"1000","previousCategoryCarryWei":{"onboarding":"0","active":"0","leader":"0"},"budgetByCategoryWei":{"onboarding":"600","active":"300","leader":"100"},"qualifiedEvents":[{"kind":"ONBOARDING","eventId":"new_1","actorWallet":"0x0000000000000000000000000000000000000001","proofId":"proof-on"},{"kind":"ACTIVE","eventId":"active_1","actorWallet":"0x0000000000000000000000000000000000000007","proofId":"proof-active"}],"entitlements":[{"entitlementId":"992131:onboarding:new_1:1:0x0000000000000000000000000000000000000002","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"420","baseClaimWei":"378","xShareHeldWei":"42"},{"entitlementId":"992131:onboarding:new_1:2:0x0000000000000000000000000000000000000003","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"90","baseClaimWei":"81","xShareHeldWei":"9"},{"entitlementId":"992131:onboarding:new_1:3:0x0000000000000000000000000000000000000004","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"48","baseClaimWei":"44","xShareHeldWei":"4"},{"entitlementId":"992131:onboarding:new_1:4:0x0000000000000000000000000000000000000005","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"30","baseClaimWei":"27","xShareHeldWei":"3"},{"entitlementId":"992131:onboarding:new_1:5:0x0000000000000000000000000000000000000006","category":"onboarding","eventId":"new_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"12","baseClaimWei":"11","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:1:0x0000000000000000000000000000000000000002","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000002","level":1,"grossWei":"210","baseClaimWei":"189","xShareHeldWei":"21"},{"entitlementId":"992131:active:active_1:2:0x0000000000000000000000000000000000000003","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000003","level":2,"grossWei":"45","baseClaimWei":"41","xShareHeldWei":"4"},{"entitlementId":"992131:active:active_1:3:0x0000000000000000000000000000000000000004","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000004","level":3,"grossWei":"24","baseClaimWei":"22","xShareHeldWei":"2"},{"entitlementId":"992131:active:active_1:4:0x0000000000000000000000000000000000000005","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000005","level":4,"grossWei":"15","baseClaimWei":"14","xShareHeldWei":"1"},{"entitlementId":"992131:active:active_1:5:0x0000000000000000000000000000000000000006","category":"active","eventId":"active_1","recipientWallet":"0x0000000000000000000000000000000000000006","level":5,"grossWei":"6","baseClaimWei":"6","xShareHeldWei":"0"},{"entitlementId":"992131:leader:direct-onboarding-leader:0:0x0000000000000000000000000000000000000002","category":"leader","eventId":"direct-onboarding-leader","recipientWallet":"0x0000000000000000000000000000000000000002","level":0,"grossWei":"100","baseClaimWei":"90","xShareHeldWei":"10"}],"generalReturnDetails":[],"categoryCarryNextWei":{"onboarding":"0","active":"0","leader":"0"},"grossEntitlementsWei":"1000","generalReturnNextWei":"0"}'::jsonb)
    INTO v_status;
  IF v_status<>'ALREADY_REHEARSED_NO_PAYOUT' THEN
    RAISE EXCEPTION 'TEST_FAILED_IDEMPOTENT_REPLAY';
  END IF;
  IF (SELECT coalesce(sum(gross_wei),0)
      FROM veinvite_multilevel_staging.entitlements
      WHERE round_id=992131)<>1000 OR
     (SELECT count(*) FROM veinvite_multilevel_staging.claim_legs)<>0 THEN
    RAISE EXCEPTION 'TEST_FAILED_NO_PAYOUT_BOUNDARY';
  END IF;
END;
$test$;
-- Exercise the service-side reservation against the real sealed fixture rows.
DO $claim$
DECLARE
  target_key text;
  wallet constant text := '0x0000000000000000000000000000000000000002';
BEGIN
  SELECT entitlement_key INTO STRICT target_key FROM veinvite_multilevel_staging.entitlements
  WHERE network='testnet' AND policy_version='multilevel-v1' AND round_id=992131
    AND recipient_wallet=wallet AND category='onboarding' AND level_no=1;
  IF public.multilevel_preview_reserve_base_claim_v1('testnet',repeat('0',42),target_key) <> 'UNAVAILABLE' THEN
    RAISE EXCEPTION 'Wrong recipient accepted';
  END IF;
  IF public.multilevel_preview_reserve_base_claim_v1('testnet',wallet,target_key) <> 'RESERVED' THEN
    RAISE EXCEPTION 'First reservation failed';
  END IF;
  IF public.multilevel_preview_reserve_base_claim_v1('testnet',wallet,target_key) <> 'ALREADY_RECORDED' THEN
    RAISE EXCEPTION 'Reservation replay failed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.multilevel_preview_list_base_claims_v1('testnet',wallet,NULL)
    WHERE key=target_key AND base='378' AND x_share='42' AND state='READY'
  ) OR EXISTS (
    SELECT 1 FROM public.multilevel_preview_list_base_claims_v1('testnet','0x0000000000000000000000000000000000000003',NULL)
    WHERE key=target_key
  ) THEN RAISE EXCEPTION 'Wallet view does not match reserved base claim'; END IF;
  IF (SELECT count(*) FROM veinvite_multilevel_staging.claim_legs WHERE entitlement_key=target_key
      AND component='BASE' AND state='READY' AND amount_wei=378 AND tx_id IS NULL) <> 1 THEN
    RAISE EXCEPTION 'Expected one unsigned base claim for 378 wei';
  END IF;
END;
$claim$;
-- No network calls. Synthetic receipts exercise the same database RPCs as the
-- private worker, including recovery after losing a successful response.
DO $receipt$
DECLARE
  work jsonb;
  wallet constant text:='0x0000000000000000000000000000000000000002';
  signer constant text:='0x'||repeat('c',40);
  tx constant text:='0x'||repeat('a',64);
  hash constant text:=repeat('b',64);
  stamp bigint:=floor(extract(epoch FROM clock_timestamp()));
BEGIN
  IF has_function_privilege('authenticated',
    'public.multilevel_preview_next_transfer_v1(text)','EXECUTE') THEN
    RAISE EXCEPTION 'Private signed journal exposed';
  END IF;
  work:=public.multilevel_preview_next_transfer_v1('testnet');
  IF (work->>'outstanding')::numeric IS DISTINCT FROM (
    SELECT sum(gross_wei) FROM veinvite_multilevel_staging.entitlements WHERE network='testnet'
  ) THEN RAISE EXCEPTION 'Unclaimed liabilities missing'; END IF;
  IF work->>'state' IS DISTINCT FROM 'READY' OR work->>'amount' IS DISTINCT FROM '378'
    THEN RAISE EXCEPTION 'Expected original sealed amount'; END IF;
  IF public.multilevel_preview_journal_transfer_v1('testnet',work->>'key',tx,'0xab',signer,hash,500)
    IS DISTINCT FROM 'JOURNALED' THEN RAISE EXCEPTION 'Journal failed'; END IF;
  IF public.multilevel_preview_journal_transfer_v1('testnet',work->>'key','0x'||repeat('d',64),'0xbc',signer,hash,501)
    IS DISTINCT FROM 'ALREADY_JOURNALED' THEN RAISE EXCEPTION 'Journal replaced'; END IF;
  work:=public.multilevel_preview_next_transfer_v1('testnet');
  IF work->>'tx' IS DISTINCT FROM tx OR work->>'raw' IS DISTINCT FROM '0xab'
    THEN RAISE EXCEPTION 'Recovery changed the original transaction'; END IF;
  BEGIN
    PERFORM public.multilevel_preview_confirm_transfer_v1('testnet',work->>'key',tx,signer,wallet,'420',hash,501,510,stamp);
    RAISE EXCEPTION 'Wrong receipt amount accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'FINALIZED_RECEIPT_MISMATCH' THEN RAISE; END IF;
  END;
  IF public.multilevel_preview_confirm_transfer_v1('testnet',work->>'key',tx,signer,wallet,'378',hash,501,510,stamp)
    IS DISTINCT FROM 'CONFIRMED' THEN RAISE EXCEPTION 'Finality write failed'; END IF;
  IF public.multilevel_preview_confirm_transfer_v1('testnet',work->>'key',tx,signer,wallet,'378',hash,501,511,stamp)
    IS DISTINCT FROM 'ALREADY_CONFIRMED' THEN RAISE EXCEPTION 'Receipt replay failed'; END IF;
  IF public.multilevel_preview_next_transfer_v1('testnet') IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM public.multilevel_preview_list_base_claims_v1('testnet',wallet,NULL)
    WHERE base='378' AND x_share='42' AND state='CONFIRMED'
  ) OR (SELECT count(*) FROM veinvite_multilevel_staging.x_share_proofs
    WHERE claimed_base_at=to_timestamp(stamp) AND post_deadline_at=to_timestamp(stamp)+interval '24 hours')<>1
  THEN RAISE EXCEPTION 'Finalized wallet amount or X window incorrect'; END IF;
END;
$receipt$;
DO $bonus$
DECLARE
  wallet constant text:='0x0000000000000000000000000000000000000002';
  signer constant text:='0x'||repeat('c',40);
  tx constant text:='0x'||repeat('e',64);
  hash constant text:=repeat('d',64);
  stamp bigint:=floor(extract(epoch FROM clock_timestamp()));
  target text;
  token uuid;
  work jsonb;
  published timestamptz:=to_timestamp(stamp)-interval '25 hours';
BEGIN
  SELECT key,share_token INTO STRICT target,token
    FROM public.multilevel_preview_list_base_claims_v1('testnet',wallet,NULL) WHERE base='378';
  IF public.multilevel_preview_x_offer_v1('testnet',signer,target) IS NOT NULL
    OR public.multilevel_preview_x_connect_v1('testnet',wallet,token) IS NULL
    OR public.multilevel_preview_x_connect_v1('testnet',signer,token) IS NOT NULL
    OR public.multilevel_preview_x_connect_v1('mainnet',wallet,token) IS NOT NULL
    OR public.multilevel_preview_x_offer_v1('testnet-staging',wallet,target) IS NOT NULL
    OR has_function_privilege('authenticated',
      'public.multilevel_preview_record_x_v1(text,text,text,uuid,text,text,timestamptz)','EXECUTE')
    THEN RAISE EXCEPTION 'X offer leaked'; END IF;
  IF public.multilevel_preview_record_x_v1('testnet',wallet,target,token,'123','321',published)
     IS DISTINCT FROM 'INVALID_POST' THEN RAISE EXCEPTION 'Pre-claim post accepted'; END IF;
  IF public.multilevel_preview_record_x_v1('testnet',wallet,target,token,'123','321',to_timestamp(stamp))
     IS DISTINCT FROM 'HOLDING' THEN RAISE EXCEPTION 'Offer binding failed'; END IF;
  IF public.multilevel_preview_record_x_v1('testnet',wallet,target,token,'123','321',to_timestamp(stamp))
     IS DISTINCT FROM 'HOLDING' OR public.multilevel_preview_next_transfer_v1('testnet') IS NOT NULL
     OR public.multilevel_preview_x_connect_v1('testnet',wallet,token) IS NOT NULL
    THEN RAISE EXCEPTION 'Premature X claim'; END IF;
  -- Another synthetic BASE receipt and its original post are more than 24 hours old.
  SELECT key INTO STRICT target FROM public.multilevel_preview_list_base_claims_v1('testnet',wallet,NULL)
    WHERE base='189';
  INSERT INTO veinvite_multilevel_staging.claim_legs
    (claim_leg_key,entitlement_key,component,state,amount_wei,tx_id,confirmed_at,confirmed_block,created_at)
    VALUES('base:'||target,target,'BASE','CONFIRMED',189,'0x'||repeat('f',64),
      published-interval '1 hour',501,published-interval '2 hours');
  INSERT INTO veinvite_multilevel_staging.x_share_proofs
    (entitlement_key,claimed_base_at,post_deadline_at,x_post_id,x_author_id,x_post_created_at,
     verify_after_at,verification_state)
    VALUES(target,published-interval '1 hour',published+interval '23 hours','999','321',published,
      published+interval '24 hours','HOLDING') RETURNING share_token INTO token;
  IF public.multilevel_preview_record_x_v1('testnet',wallet,target,token,'999','322',published)
    IS DISTINCT FROM 'INVALID_POST' THEN RAISE EXCEPTION 'Author substitution accepted'; END IF;
  IF public.multilevel_preview_record_x_v1('testnet',wallet,target,token,'999','321',published)
    IS DISTINCT FROM 'RESERVED' THEN RAISE EXCEPTION 'X reservation failed'; END IF;
  IF public.multilevel_preview_record_x_v1('testnet',wallet,target,token,'999','321',published)
    IS DISTINCT FROM 'ALREADY_RECORDED' THEN RAISE EXCEPTION 'X reservation replay'; END IF;
  work:=public.multilevel_preview_next_transfer_v1('testnet');
  IF work->>'component' IS DISTINCT FROM 'X' OR work->>'amount' IS DISTINCT FROM '21'
    THEN RAISE EXCEPTION 'Incorrect X amount'; END IF;
  IF (work->>'outstanding')::numeric IS DISTINCT FROM (
    SELECT sum(gross_wei)-378-189 FROM veinvite_multilevel_staging.entitlements WHERE network='testnet'
  ) THEN RAISE EXCEPTION 'Paid amounts or held X funds counted incorrectly'; END IF;
  PERFORM public.multilevel_preview_journal_transfer_v1('testnet',work->>'key',tx,'0xcd',signer,hash,512);
  PERFORM public.multilevel_preview_confirm_transfer_v1('testnet',work->>'key',tx,signer,wallet,'21',
    hash,513,520,floor(extract(epoch FROM clock_timestamp()))::bigint);
  IF public.multilevel_preview_next_transfer_v1('testnet') IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM public.multilevel_preview_list_base_claims_v1('testnet',wallet,NULL)
      WHERE key=target AND state='CONFIRMED' AND x_state='CONFIRMED' AND x_share='21'
  ) THEN RAISE EXCEPTION 'X confirmation did not reconcile'; END IF;
END;
$bonus$;
DO $expiry$
DECLARE
  target text;
  receipt timestamptz:=clock_timestamp()-interval '26 hours';
BEGIN
  SELECT entitlement_key INTO STRICT target FROM veinvite_multilevel_staging.entitlements
    WHERE round_id=992131 AND category='onboarding' AND level_no=2;
  INSERT INTO veinvite_multilevel_staging.claim_legs
    (claim_leg_key,entitlement_key,component,state,amount_wei,tx_id,confirmed_at,confirmed_block,created_at)
    VALUES('base:'||target,target,'BASE','CONFIRMED',81,'0x'||repeat('9',64),receipt,510,receipt-interval '1 hour');
  INSERT INTO veinvite_multilevel_staging.x_share_proofs
    (entitlement_key,claimed_base_at,post_deadline_at)
    VALUES(target,receipt,receipt+interval '24 hours');
  FOR next_round IN 992132..992133 LOOP
    INSERT INTO veinvite_multilevel_staging.round_books
      (network,policy_version,round_id,participant_pool_wei,budget_onboarding_wei,budget_active_wei,budget_leader_wei)
      VALUES('testnet','multilevel-v1',next_round,0,0,0,0);
    UPDATE veinvite_multilevel_staging.round_books SET lifecycle='FROZEN',input_fingerprint=repeat('c',64)
      WHERE network='testnet' AND round_id=next_round;
  END LOOP;
  IF (SELECT count(*) FROM veinvite_multilevel_staging.return_ledger WHERE reason='X_EXPIRED')<>1
     OR NOT EXISTS (SELECT 1 FROM veinvite_multilevel_staging.return_ledger
       WHERE source_entitlement_key=target AND amount_wei=9 AND destination_round_id=992132)
     OR NOT EXISTS (SELECT 1 FROM veinvite_multilevel_staging.x_share_proofs
       WHERE entitlement_key=target AND verification_state='EXPIRED')
    THEN RAISE EXCEPTION 'Unused X reward not released exactly once'; END IF;
END;
$expiry$;
ROLLBACK;
