-- Disposable database only. Synthetic wallets and posts, always rolled back.
BEGIN;
-- Only the columns the guards read. Skipped where the real tables already exist.
CREATE TABLE IF NOT EXISTS public.reward_x_promotion_post_submissions(x_post_id text,submission_state text);
CREATE TABLE IF NOT EXISTS public.reward_x_promotion_post_verifications(x_post_id text,verification_state text);
CREATE TABLE IF NOT EXISTS public.reward_x_promotion_receipts(x_post_id text);
DO $overlap$
DECLARE
 s text:='0x'||repeat('8',40); inviter text:='0x'||repeat('9',40); fresh text:='0x'||repeat('7',40);
 h text:=repeat('a',64); ups jsonb; offer uuid; bind text:=repeat('b',64); posted timestamptz:=now()-interval '1 hour'; post text;
BEGIN
 ups:=jsonb_build_object('uplines',jsonb_build_array(jsonb_build_object('wallet',inviter,'active',true)));
 INSERT INTO veinvite_multilevel_staging.round_books(network,policy_version,round_id,participant_pool_wei,
  budget_onboarding_wei,budget_active_wei,budget_leader_wei) VALUES('testnet','multilevel-v1',992240,1000,600,300,100);
 INSERT INTO public.invitations(id,invite_code,activation_network,invitee_wallet,status,reward_status)
 VALUES(992240,'ABC2349','testnet',s,'COMPLETED','PAID');

 -- Paid under the old policy: no new onboarding reward, but one leader credit.
 BEGIN
  INSERT INTO veinvite_multilevel_staging.verified_events(network,policy_version,round_id,event_key,event_kind,
   actor_wallet,first_onboarded_round_id,rewarded_dapp_round_id,proof_version,chain_proof_fingerprint,identity_clearance_ref,evidence)
  VALUES('testnet','multilevel-v1',992240,'old_full','ONBOARDING',s,992240,992239,'fixture',h,'ref-old',ups);
  RAISE EXCEPTION 'PAID_TWICE';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'MULTILEVEL_MISSION_ALREADY_PAID' THEN RAISE; END IF;
 END;
 INSERT INTO veinvite_multilevel_staging.verified_events(network,policy_version,round_id,event_key,event_kind,
  actor_wallet,first_onboarded_round_id,rewarded_dapp_round_id,proof_version,chain_proof_fingerprint,identity_clearance_ref,evidence)
 VALUES('testnet','multilevel-v1',992240,'old_leader','ONBOARDING',s,992240,992239,'fixture',h,'ref-old',ups||'{"leaderOnly":true}');

 -- A reviewed old mission that is not paid yet cannot enter as a new one.
 INSERT INTO veinvite_multilevel_staging.candidate_chain_observations(network,policy_version,round_id,wallet,kind,
  first_onboarded_round_id,dapp_round_id,scan_fingerprint,observed_eligible,observation)
 VALUES('testnet','multilevel-v1',992240,fresh,'ONBOARDING',992240,992239,h,true,'{}');
 INSERT INTO veinvite_multilevel_staging.candidate_review_packets(network,round_id,wallet,
  source_scan_fingerprint,evidence_fingerprint,review_packet)
 VALUES('testnet',992240,fresh,h,h,'{"source":"READ_ONLY_ONBOARDING_CROSSCHECK_V1","leaderOnly":true}');
 BEGIN
  INSERT INTO veinvite_multilevel_staging.verified_events(network,policy_version,round_id,event_key,event_kind,
   actor_wallet,first_onboarded_round_id,rewarded_dapp_round_id,proof_version,chain_proof_fingerprint,identity_clearance_ref,evidence)
  VALUES('testnet','multilevel-v1',992240,'unpaid_full','ONBOARDING',fresh,992240,992239,'fixture',repeat('c',64),'ref-new',ups);
  RAISE EXCEPTION 'POLICY_IGNORED';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'MULTILEVEL_MISSION_POLICY_MISMATCH' THEN RAISE; END IF;
 END;

 -- One post cannot earn an old and a new share reward.
 INSERT INTO veinvite_multilevel_staging.wallet_rounds_v2
 VALUES('testnet',992240,now()-interval '1 day',now()+interval '1 day');
 INSERT INTO veinvite_multilevel_staging.wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown,requested,confirmed,receipt)
 VALUES('testnet',992240,inviter,10,0,9,1,'[{"category":"leader","baseClaimWei":"9","xShareHeldWei":"1"}]',
  now()-interval '3 hours',now()-interval '2 hours','0x'||repeat('d',64));
 INSERT INTO veinvite_multilevel_staging.offers_v2(network,round_id,wallet,category,amount)
 VALUES('testnet',992240,inviter,'leader',1) ON CONFLICT DO NOTHING;
 SELECT token INTO offer FROM veinvite_multilevel_staging.offers_v2
 WHERE network='testnet' AND round_id=992240 AND wallet=inviter;
 INSERT INTO public.reward_x_promotion_post_submissions(x_post_id,submission_state)
 VALUES('901','PENDING'),('902','VERIFIED'),('904','INVALID'),('905','INVALID');
 INSERT INTO public.reward_x_promotion_post_verifications(x_post_id,verification_state) VALUES('903','INITIAL_VERIFIED');
 INSERT INTO public.reward_x_promotion_receipts(x_post_id) VALUES('904');
 FOREACH post IN ARRAY ARRAY['901','902','903','904'] LOOP
  IF public.multilevel_preview_share_check_v2('testnet',inviter,offer,bind,'PUBLIC',post,posted,NULL)<>'INVALID_POST'
   OR EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2 WHERE token=offer)
  THEN RAISE EXCEPTION 'OLD_POST_REUSED %',post; END IF;
 END LOOP;
 -- A rejected, unpaid submission does not use up the post.
 IF public.multilevel_preview_share_check_v2('testnet',inviter,offer,bind,'PUBLIC','905',posted,NULL)<>'HOLDING'
 THEN RAISE EXCEPTION 'VALID_POST_BLOCKED'; END IF;
END;
$overlap$;
ROLLBACK;
