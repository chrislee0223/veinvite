-- Disposable database only. Synthetic wallets, always rolled back.
BEGIN;
CREATE FUNCTION pg_temp.w(x text) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||repeat(x,40) $$;
CREATE FUNCTION pg_temp.fails(stmt text,reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN
  IF SQLERRM<>reason THEN RAISE EXCEPTION 'EXPECTED % GOT %',reason,SQLERRM; END IF; RETURN;
 END;
 RAISE EXCEPTION 'ACCEPTED: %',reason;
END $$;
CREATE FUNCTION pg_temp.take() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.multilevel_preview_settle_take_v2('testnet-staging',100,500,599) $$;
CREATE FUNCTION pg_temp.free() RETURNS void LANGUAGE sql AS $$
 UPDATE veinvite_multilevel_staging.settle_rounds_v2 SET lease=NULL;
 UPDATE veinvite_multilevel_staging.settle_items_v2 SET due=now()-interval '1 hour'; $$;
CREATE FUNCTION pg_temp.put(t jsonb,who text,k text,s text,rev bigint DEFAULT NULL,obs jsonb DEFAULT NULL,pkt jsonb DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
 SELECT public.multilevel_preview_settle_result_v2('testnet-staging',100,(t->>'lease')::uuid,who,k,s,'why',
  CASE s WHEN 'DONE' THEN encode(sha256(convert_to(who||k,'UTF8')),'hex') END,rev,obs,pkt) $$;
-- The same shape the application stores.
CREATE FUNCTION pg_temp.event(who text,k text,ups jsonb,first bigint) RETURNS TABLE(obs jsonb,pkt jsonb) LANGUAGE sql AS $$
 SELECT jsonb_build_object('authority','READ_ONLY_CHAIN_OBSERVATION','network','testnet-staging','wallet',who,'kind',k,
   'earningRoundId',100,'dappRoundId',CASE k WHEN 'ACTIVE' THEN 100 ELSE 99 END,'verdict',jsonb_build_object('eligible',true)),
  jsonb_build_object('firstOnboardedRound',first,'review',jsonb_build_object('status','REVIEW_REQUIRED','payable',false,
   'source',CASE k WHEN 'ACTIVE' THEN 'READ_ONLY_CHAIN_AND_LEGACY_CROSSCHECK_V1' ELSE 'READ_ONLY_ONBOARDING_CROSSCHECK_V1' END,
   'network','testnet-staging','wallet',who,'roundId',100,'evidenceFingerprint',encode(sha256(convert_to(k||who,'UTF8')),'hex'),
   'structurallyEligible',true,'rejectionReasons','[]'::jsonb,'leaderOnly',false,'directInviterWallet',ups#>>'{0,wallet}',
   'lineage',jsonb_build_object('wallet',who,'ancestors',ups))) $$;

-- Nothing runs before an operator records the first round.
DO $$ BEGIN
 IF public.multilevel_preview_windows_due_v2('testnet-staging') IS NOT NULL
  OR public.multilevel_preview_settle_status_v2('testnet-staging')->>'phase'<>'IDLE' THEN RAISE EXCEPTION 'RAN_BEFORE_LAUNCH'; END IF;
END $$;
SELECT veinvite_multilevel_staging.start_v2('testnet-staging',100,600,now()-interval '30 days');

-- Round windows: exact start, estimated end, no gaps.
DO $$ DECLARE t timestamptz:=now(); BEGIN
 IF public.multilevel_preview_windows_due_v2('testnet-staging')<>'{"next":100,"last":null,"due":true}'::jsonb THEN RAISE EXCEPTION 'DUE_FIRST'; END IF;
 PERFORM pg_temp.fails($q$SELECT public.multilevel_preview_window_v2('testnet-staging',101,now(),now()+interval '1 day')$q$,'WINDOW_GAP');
 PERFORM pg_temp.fails($q$SELECT public.multilevel_preview_window_v2('testnet-staging',100,now()+interval '1 hour',now()+interval '1 day')$q$,'INVALID_WINDOW');
 IF public.multilevel_preview_window_v2('testnet-staging',100,t-interval '1 day',t+interval '30 minutes')<>'ADDED'
  OR public.multilevel_preview_window_v2('testnet-staging',100,t-interval '1 day',t+interval '30 minutes')<>'KNOWN'
  OR public.multilevel_preview_window_v2('testnet-staging',100,t-interval '1 day',t+interval '20 minutes')<>'KNOWN'
  OR public.multilevel_preview_window_v2('testnet-staging',100,t-interval '1 day',t+interval '40 minutes')<>'EXTENDED'
 THEN RAISE EXCEPTION 'WINDOW_STATES'; END IF;
 PERFORM pg_temp.fails($q$SELECT public.multilevel_preview_window_v2('testnet-staging',100,now(),now()+interval '1 day')$q$,'WINDOW_CONFLICT');
 IF public.multilevel_preview_windows_due_v2('testnet-staging')->>'due'<>'true' THEN RAISE EXCEPTION 'DUE_NEAR_END'; END IF;
END $$;
INSERT INTO veinvite_multilevel_staging.fresh_v2(network,round_id,amount,reference) VALUES('testnet-staging',100,1000000,'fixture-pool');
SELECT public.multilevel_preview_tick_v2('testnet-staging');
DO $$ BEGIN
 IF veinvite_multilevel_staging.pool_status_v2('testnet-staging',100)<>'READY' THEN RAISE EXCEPTION 'FIRST_ROUND_NOT_FUNDED'; END IF;
 IF pg_temp.take()->>'phase'<>'IDLE' THEN RAISE EXCEPTION 'SETTLED_WHILE_OPEN'; END IF;
END $$;

-- a: root. b: earlier member under a. c: finished this round under b. d: started but did not finish.
-- e: barred earlier member under b. f: outsider on another network.
INSERT INTO public.invitations(id,invite_code,activation_network,inviter_wallet,invitee_wallet,status,reward_status,sybil_status,
 activation_block,activated_at,vote_round_id) VALUES
 (9101,'AAA2222','testnet-staging',pg_temp.w('a'),pg_temp.w('b'),'COMPLETED','PAID','CLEAR',100,now(),90),
 (9102,'BBB2222','testnet-staging',pg_temp.w('b'),pg_temp.w('c'),'COMPLETED','PENDING','CLEAR',510,now(),100),
 (9103,'CCC2222','testnet-staging',pg_temp.w('a'),pg_temp.w('d'),'ACTIVATING','PENDING','PENDING',520,now(),NULL),
 (9104,'DDD2222','testnet-staging',pg_temp.w('b'),pg_temp.w('e'),'COMPLETED','PAID','CLEAR',110,now(),90),
 (9105,'EEE2222','testnet',pg_temp.w('a'),pg_temp.w('f'),'COMPLETED','PENDING','CLEAR',510,now(),100);
INSERT INTO public.sybil_v2_referral_assessments(network,invite_code,state,revision) VALUES
 ('testnet-staging','AAA2222','CLEAR',1),('testnet-staging','BBB2222','CLEAR',1),('testnet-staging','DDD2222','CLEAR',1);
INSERT INTO public.sybil_v2_wallet_restrictions(network,wallet_address,status) VALUES('testnet-staging',pg_temp.w('e'),'ACTIVE');
INSERT INTO public.referral_activation_country_facts(source_invitation_id,country_code,country_source) VALUES(9102,'KR','TRUSTED_EDGE');
INSERT INTO veinvite_multilevel_staging.members_v2(network,wallet,inviter,first_round) VALUES
 ('testnet-staging',pg_temp.w('a'),NULL,1),('testnet-staging',pg_temp.w('b'),pg_temp.w('a'),90),('testnet-staging',pg_temp.w('e'),pg_temp.w('b'),90);
SELECT public.multilevel_preview_window_v2('testnet-staging',101,clock_timestamp(),now()+interval '7 days');

DO $$ DECLARE t jsonb; e record; ups_b jsonb; ups_c jsonb; r text; g jsonb;
 a text:=pg_temp.w('a'); b text:=pg_temp.w('b'); c text:=pg_temp.w('c'); d text:=pg_temp.w('d');
BEGIN
 ups_b:=jsonb_build_array(jsonb_build_object('wallet',a,'active',true),'{"wallet":null,"active":false}'::jsonb);
 ups_c:=jsonb_build_array(jsonb_build_object('wallet',b,'active',true),jsonb_build_object('wallet',a,'active',true));
 -- Activity first, without the barred member.
 t:=pg_temp.take();
 IF t->>'stage'<>'ACTIVITY' OR (SELECT string_agg(i->>'wallet',',' ORDER BY i->>'wallet') FROM jsonb_array_elements(t->'items') i)
   <>concat_ws(',',a,b,c) THEN RAISE EXCEPTION 'ACTIVITY_SCOPE %',t; END IF;
 IF NOT (SELECT blocked FROM veinvite_multilevel_staging.members_v2 WHERE network='testnet-staging' AND wallet=pg_temp.w('e'))
 THEN RAISE EXCEPTION 'BARRED_MEMBER_SHOWN'; END IF;
 IF pg_temp.take()->>'phase'<>'BUSY' THEN RAISE EXCEPTION 'LEASE_SHARED'; END IF;
 PERFORM pg_temp.put(t,a,'ACTIVITY','DONE'); PERFORM pg_temp.put(t,b,'ACTIVITY','RETRY'); PERFORM pg_temp.put(t,c,'ACTIVITY','EXCLUDED');
 UPDATE veinvite_multilevel_staging.settle_rounds_v2 SET lease=NULL;
 IF pg_temp.take()->>'phase'<>'WAITING' THEN RAISE EXCEPTION 'EVENTS_BEFORE_ACTIVITY'; END IF;
 PERFORM pg_temp.free(); t:=pg_temp.take();
 PERFORM pg_temp.put(t,b,'ACTIVITY','DONE');
 -- Events: c and d as new missions, b as an active member. A root has no reward event.
 PERFORM pg_temp.free(); t:=pg_temp.take();
 IF t->>'stage'<>'EVENTS' OR (SELECT string_agg(concat_ws(':',i->>'wallet',i->>'kind',i->>'status',i->>'block',i->>'settled'),',' ORDER BY i->>'wallet')
   FROM jsonb_array_elements(t->'items') i)<>concat_ws(',',b||':ACTIVE:false',c||':ONBOARDING:COMPLETED:510:false',d||':ONBOARDING:ACTIVATING:520:false')
 THEN RAISE EXCEPTION 'EVENT_SCOPE %',t; END IF;
 g:=public.multilevel_preview_settle_graph_v2('testnet-staging',100);
 IF jsonb_array_length(g->'edges')<>3 OR g->'active'<>jsonb_build_array(a,b) THEN RAISE EXCEPTION 'GRAPH %',g; END IF;
 SELECT * INTO e FROM pg_temp.event(c,'ONBOARDING',ups_c,100); PERFORM pg_temp.put(t,c,'ONBOARDING','DONE',1,e.obs,e.pkt);
 PERFORM pg_temp.put(t,d,'ONBOARDING','EXCLUDED'); PERFORM pg_temp.put(t,b,'ACTIVE','REVIEW');
 PERFORM pg_temp.fails(format('SELECT public.multilevel_preview_settle_promote_v2(%L,100,%L)','testnet-staging',t->>'lease'),'SETTLE_INCOMPLETE');
 IF (public.multilevel_preview_settle_status_v2('testnet-staging')->>'review')::int<>1 THEN RAISE EXCEPTION 'REVIEW_NOT_REPORTED'; END IF;
 PERFORM pg_temp.fails(format('SELECT public.multilevel_preview_settle_promote_v2(%L,100,%L)','testnet-staging',gen_random_uuid()),'SETTLE_LEASE_LOST');
 -- The person decided. The same item is read again.
 PERFORM pg_temp.free(); t:=pg_temp.take();
 SELECT * INTO e FROM pg_temp.event(b,'ACTIVE',ups_b,90); PERFORM pg_temp.put(t,b,'ACTIVE','DONE',1,e.obs,e.pkt);
 PERFORM pg_temp.free(); t:=pg_temp.take();
 IF t->>'phase'<>'PROMOTE' THEN RAISE EXCEPTION 'NOT_READY %',t; END IF;
 -- A new security verdict just before settlement sends only that result back.
 UPDATE public.sybil_v2_referral_assessments SET revision=2 WHERE invite_code='AAA2222';
 IF public.multilevel_preview_settle_promote_v2('testnet-staging',100,(t->>'lease')::uuid)->>'phase'<>'RECHECK'
  OR (SELECT string_agg(wallet,',') FROM veinvite_multilevel_staging.settle_items_v2 WHERE state='PENDING')<>b
  OR EXISTS(SELECT FROM veinvite_multilevel_staging.verified_events WHERE network='testnet-staging') THEN RAISE EXCEPTION 'STALE_REVIEW_PROMOTED'; END IF;
 PERFORM pg_temp.free(); t:=pg_temp.take(); PERFORM pg_temp.put(t,b,'ACTIVE','DONE',2,e.obs,e.pkt);
 -- An upline barred at the last moment changes everyone below.
 PERFORM pg_temp.free(); t:=pg_temp.take();
 INSERT INTO public.sybil_v2_wallet_restrictions(network,wallet_address,status) VALUES('testnet-staging',a,'ACTIVE');
 r:=public.multilevel_preview_settle_promote_v2('testnet-staging',100,(t->>'lease')::uuid)->>'phase';
 IF r<>'RECHECK' OR (SELECT count(*) FROM veinvite_multilevel_staging.settle_items_v2 WHERE state='PENDING')<>2
  OR (SELECT state FROM veinvite_multilevel_staging.settle_items_v2 WHERE wallet=a)<>'EXCLUDED' THEN RAISE EXCEPTION 'BARRED_UPLINE_PAID'; END IF;
 PERFORM pg_temp.free(); t:=pg_temp.take();
 SELECT * INTO e FROM pg_temp.event(b,'ACTIVE',jsonb_set(ups_b,'{0,active}','false'),90); PERFORM pg_temp.put(t,b,'ACTIVE','DONE',2,e.obs,e.pkt);
 SELECT * INTO e FROM pg_temp.event(c,'ONBOARDING',jsonb_set(ups_c,'{1,active}','false'),100); PERFORM pg_temp.put(t,c,'ONBOARDING','DONE',1,e.obs,e.pkt);
 PERFORM pg_temp.free(); t:=pg_temp.take();
 IF public.multilevel_preview_settle_promote_v2('testnet-staging',100,(t->>'lease')::uuid)<>'{"phase":"SEAL","events":2}'::jsonb
 THEN RAISE EXCEPTION 'NOT_PROMOTED'; END IF;
 -- A lost answer repeats without a second event.
 IF public.multilevel_preview_settle_promote_v2('testnet-staging',100,(t->>'lease')::uuid)<>'{"phase":"SEAL","events":2}'::jsonb
 THEN RAISE EXCEPTION 'PROMOTED_TWICE'; END IF;
 PERFORM pg_temp.free();
 t:=pg_temp.take(); IF t->>'phase'<>'SEAL' OR (t->>'events')::int<>2 THEN RAISE EXCEPTION 'NO_RESUME %',t; END IF;
 IF (SELECT concat_ws(',',inviter,first_round,country) FROM veinvite_multilevel_staging.members_v2 WHERE network='testnet-staging' AND wallet=c)
  IS DISTINCT FROM concat_ws(',',b,100,'KR') THEN RAISE EXCEPTION 'NEW_MEMBER_MISSING'; END IF;
 PERFORM pg_temp.fails($q$SELECT public.multilevel_preview_settle_take_v2('mainnet',100,500,599)$q$,'DISABLED');
END $$;
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.multilevel_preview_settle_promote_v2(text,bigint,uuid)','EXECUTE')
  OR has_function_privilege('anon','public.multilevel_preview_window_v2(text,bigint,timestamptz,timestamptz)','EXECUTE')
  OR has_function_privilege('service_role','veinvite_multilevel_staging.start_v2(text,bigint,bigint,timestamptz)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.multilevel_preview_settle_take_v2(text,bigint,bigint,bigint)','EXECUTE')
 THEN RAISE EXCEPTION 'SETTLEMENT_ACCESS'; END IF;
END $$;
-- NEXT
ROLLBACK;
