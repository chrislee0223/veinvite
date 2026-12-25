-- Apply after share_search_preview_v2. Preview only. No signer or transfer.
-- Collects the evidence of a finished round, re-checks it, and hands one complete round to the existing seal.
BEGIN;
DO $guard$ BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet')
    OR veinvite_multilevel_staging.enabled_v2('mainnet')
    OR to_regprocedure('public.multilevel_preview_share_searched_v2(text,uuid,uuid[])') IS NULL
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
END; $guard$;

-- The first five-level round. Recorded once by an operator; nothing below runs without it.
CREATE TABLE veinvite_multilevel_staging.launch_v2(
 network text PRIMARY KEY CHECK(network IN ('testnet','testnet-staging')),
 first_round bigint NOT NULL CHECK(first_round>1),
 first_block bigint NOT NULL CHECK(first_block>0),
 activated timestamptz NOT NULL
);
CREATE TABLE veinvite_multilevel_staging.settle_rounds_v2(
 network text NOT NULL, round_id bigint NOT NULL,
 lease uuid, lease_until timestamptz, started timestamptz NOT NULL DEFAULT clock_timestamp(),
 seeded boolean NOT NULL DEFAULT false, promoted timestamptz,
 PRIMARY KEY(network,round_id),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.pool_windows_v2
);
-- Working notes, not money. Only promote_v2 below turns a complete set into ledger rows.
-- ACTIVITY: did this wallet use a rewarded dApp and vote. ONBOARDING and ACTIVE: one reward event.
CREATE TABLE veinvite_multilevel_staging.settle_items_v2(
 network text NOT NULL, round_id bigint NOT NULL,
 wallet text NOT NULL CHECK(wallet ~ '^0x[0-9a-f]{40}$'),
 kind text NOT NULL CHECK(kind IN ('ACTIVITY','ONBOARDING','ACTIVE')),
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','DONE','EXCLUDED','REVIEW')),
 reason text CHECK(length(reason)<=200), attempts integer NOT NULL DEFAULT 0,
 due timestamptz NOT NULL DEFAULT clock_timestamp(),
 fingerprint text CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 revision bigint, observation jsonb, packet jsonb,
 PRIMARY KEY(network,round_id,wallet,kind),
 FOREIGN KEY(network,round_id) REFERENCES veinvite_multilevel_staging.settle_rounds_v2,
 CHECK(state<>'DONE' OR fingerprint IS NOT NULL),
 CHECK(state<>'DONE' OR kind='ACTIVITY' OR (revision IS NOT NULL AND observation IS NOT NULL AND packet IS NOT NULL))
);
CREATE INDEX settle_due_v2 ON veinvite_multilevel_staging.settle_items_v2(network,round_id,due)
 WHERE state IN ('PENDING','REVIEW');
ALTER TABLE veinvite_multilevel_staging.launch_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.settle_rounds_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.settle_items_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.launch_v2,veinvite_multilevel_staging.settle_rounds_v2,
 veinvite_multilevel_staging.settle_items_v2 FROM PUBLIC,anon,authenticated,service_role;

-- Operator only. The round before the first one has no five-level results, so it is closed empty.
CREATE FUNCTION veinvite_multilevel_staging.start_v2(net text,r bigint,block_no bigint,at_time timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(net) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 INSERT INTO veinvite_multilevel_staging.launch_v2 VALUES(net,r,block_no,at_time);
 INSERT INTO veinvite_multilevel_staging.round_books(network,policy_version,round_id,participant_pool_wei,
  budget_onboarding_wei,budget_active_wei,budget_leader_wei) VALUES(net,'multilevel-v1',r-1,0,0,0,0);
 UPDATE veinvite_multilevel_staging.round_books SET lifecycle='FROZEN',input_fingerprint=repeat('0',64)
 WHERE network=net AND policy_version='multilevel-v1' AND round_id=r-1;
 UPDATE veinvite_multilevel_staging.round_books SET lifecycle='SEALED'
 WHERE network=net AND policy_version='multilevel-v1' AND round_id=r-1;
END;
$$;

CREATE FUNCTION veinvite_multilevel_staging.barred_v2(net text,who text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public.sybil_v2_wallet_restrictions
   WHERE network=net AND wallet_address=who AND status='ACTIVE')
  OR EXISTS(SELECT FROM public.sybil_v2_referral_invalidations
   WHERE network=net AND invitee_wallet=who AND status='ACTIVE');
$$;

-- Rounds the schedule still has to register. The chain supplies the boundaries.
CREATE FUNCTION public.multilevel_preview_windows_due_v2(p_network text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN NOT veinvite_multilevel_staging.enabled_v2(p_network) OR l.network IS NULL THEN NULL
  ELSE jsonb_build_object('next',coalesce(w.round_id+1,l.first_round),'last',w.round_id,
   'due',w.round_id IS NULL OR w.closes<=statement_timestamp()+interval '1 hour') END
 FROM (SELECT 1) one
 LEFT JOIN veinvite_multilevel_staging.launch_v2 l ON l.network=p_network
 LEFT JOIN LATERAL (SELECT round_id,closes FROM veinvite_multilevel_staging.pool_windows_v2
  WHERE network=p_network ORDER BY round_id DESC LIMIT 1) w ON true;
$$;

-- The end of a running round is an estimate. The start of the next round replaces it.
CREATE FUNCTION public.multilevel_preview_window_v2(p_network text,p_round bigint,p_opens timestamptz,p_closes timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE l record; before record; known record;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('wallet-v2:'||p_network,0));
 SELECT * INTO STRICT l FROM veinvite_multilevel_staging.launch_v2 WHERE network=p_network;
 SELECT * INTO known FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=p_network AND round_id=p_round;
 IF FOUND THEN
  IF known.opens<>p_opens THEN RAISE EXCEPTION 'WINDOW_CONFLICT'; END IF;
  -- Slow blocks move the end back. Claims may gain time, never lose it before the round really ends.
  IF p_closes>known.closes+interval '20 seconds' AND p_closes<known.closes+interval '1 day' AND NOT EXISTS(
   SELECT FROM veinvite_multilevel_staging.pool_windows_v2 WHERE network=p_network AND round_id>p_round) THEN
   UPDATE veinvite_multilevel_staging.pool_windows_v2 SET closes=p_closes WHERE network=p_network AND round_id=p_round;
   UPDATE veinvite_multilevel_staging.wallet_rounds_v2 SET closes=p_closes
   WHERE network=p_network AND round_id=p_round-1 AND opens=p_opens;
   RETURN 'EXTENDED';
  END IF;
  RETURN 'KNOWN';
 END IF;
 IF p_opens IS NULL OR p_closes IS NULL OR p_opens>=p_closes OR p_opens>clock_timestamp()
  OR p_round<l.first_round THEN RAISE EXCEPTION 'INVALID_WINDOW'; END IF;
 SELECT * INTO before FROM veinvite_multilevel_staging.pool_windows_v2
 WHERE network=p_network ORDER BY round_id DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF before.round_id<>p_round-1 OR before.opens>=p_opens THEN RAISE EXCEPTION 'WINDOW_GAP'; END IF;
  UPDATE veinvite_multilevel_staging.pool_windows_v2 SET closes=p_opens
  WHERE network=p_network AND round_id=before.round_id;
  -- Claims paid during that round end with it. A claim already returned stays returned.
  UPDATE veinvite_multilevel_staging.wallet_rounds_v2 SET closes=p_opens
  WHERE network=p_network AND round_id=before.round_id-1 AND opens=before.opens;
 ELSIF p_round<>l.first_round THEN RAISE EXCEPTION 'WINDOW_GAP'; END IF;
 INSERT INTO veinvite_multilevel_staging.pool_windows_v2 VALUES(p_network,p_round,p_opens,p_closes,0);
 RETURN 'ADDED';
END;
$$;

CREATE FUNCTION veinvite_multilevel_staging.settle_round_v2(net text)
RETURNS TABLE(round_id bigint,opens timestamptz,closes timestamptz) LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT w.round_id,w.opens,w.closes FROM veinvite_multilevel_staging.pool_windows_v2 w
 JOIN veinvite_multilevel_staging.launch_v2 l ON l.network=w.network AND w.round_id>=l.first_round
 WHERE w.network=net AND w.closes<=statement_timestamp() AND NOT EXISTS(
  SELECT FROM veinvite_multilevel_staging.round_books b WHERE b.network=w.network AND b.round_id=w.round_id
   AND b.policy_version='multilevel-v1' AND b.lifecycle='SEALED')
 ORDER BY w.round_id LIMIT 1;
$$;

-- For alarms and the operator. Counts only.
CREATE FUNCTION public.multilevel_preview_settle_status_v2(p_network text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w record;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 SELECT * INTO w FROM veinvite_multilevel_staging.settle_round_v2(p_network);
 IF NOT FOUND THEN RETURN jsonb_build_object('phase','IDLE'); END IF;
 RETURN jsonb_build_object('phase','OPEN','round',w.round_id,'closed',w.closes,
  'funded',coalesce(veinvite_multilevel_staging.pool_status_v2(p_network,w.round_id)='READY',false),
  'late',w.closes<=statement_timestamp()-interval '3 hours',
  'review',(SELECT count(*) FROM veinvite_multilevel_staging.settle_items_v2
    WHERE network=p_network AND round_id=w.round_id AND state='REVIEW'),
  'pending',(SELECT count(*) FROM veinvite_multilevel_staging.settle_items_v2
    WHERE network=p_network AND round_id=w.round_id AND state='PENDING'));
END;
$$;

-- p_from and p_to are the first and last block of the round before, where new missions used their dApps.
CREATE FUNCTION public.multilevel_preview_settle_take_v2(p_network text,p_round bigint,p_from bigint,p_to bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w record; l record; s record; ticket uuid:=gen_random_uuid(); stage text; items jsonb;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_from<1 OR p_to<p_from THEN RAISE EXCEPTION 'INVALID_BLOCKS'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('settle-v2:'||p_network,0));
 SELECT * INTO w FROM veinvite_multilevel_staging.settle_round_v2(p_network);
 IF NOT FOUND OR w.round_id<>p_round THEN RETURN jsonb_build_object('phase','IDLE'); END IF;
 IF veinvite_multilevel_staging.pool_status_v2(p_network,p_round) IS DISTINCT FROM 'READY'
 THEN RETURN jsonb_build_object('phase','FUNDING_REQUIRED','round',p_round); END IF;
 SELECT * INTO STRICT l FROM veinvite_multilevel_staging.launch_v2 WHERE network=p_network;
 INSERT INTO veinvite_multilevel_staging.settle_rounds_v2(network,round_id) VALUES(p_network,p_round) ON CONFLICT DO NOTHING;
 UPDATE veinvite_multilevel_staging.settle_rounds_v2 q SET lease=ticket,lease_until=clock_timestamp()+interval '4 minutes'
 WHERE q.network=p_network AND q.round_id=p_round AND (q.lease IS NULL OR q.lease_until<=clock_timestamp())
 RETURNING * INTO s;
 IF NOT FOUND THEN RETURN jsonb_build_object('phase','BUSY','round',p_round); END IF;
 IF s.promoted IS NOT NULL THEN
  RETURN jsonb_build_object('phase','SEAL','round',p_round,'lease',ticket,'events',(SELECT count(*)
   FROM veinvite_multilevel_staging.verified_events WHERE network=p_network AND round_id=p_round));
 END IF;
 IF NOT s.seeded THEN
  UPDATE veinvite_multilevel_staging.members_v2 m SET blocked=NOT m.blocked
  WHERE m.network=p_network AND m.blocked<>veinvite_multilevel_staging.barred_v2(p_network,m.wallet);
  UPDATE veinvite_multilevel_staging.settle_rounds_v2 SET seeded=true WHERE network=p_network AND round_id=p_round;
 END IF;
 -- Missions still open in this window are checked too. A completed one that is not recorded yet
 -- keeps the round waiting instead of losing its reward.
 INSERT INTO veinvite_multilevel_staging.settle_items_v2(network,round_id,wallet,kind)
 SELECT DISTINCT p_network,p_round,lower(i.invitee_wallet),'ONBOARDING' FROM public.invitations i
 WHERE i.activation_network=p_network AND i.invitee_wallet ~* '^0x[0-9a-f]{40}$'
  AND ((i.status='COMPLETED' AND i.vote_round_id=p_round)
   OR (i.status='ACTIVATING' AND i.ineligible_at IS NULL AND (i.activation_block BETWEEN p_from AND p_to
    OR EXISTS(SELECT FROM reward_admission_bridge.mission_retry_attempts_v1 t
     WHERE t.invitation_id=i.id AND t.network=p_network AND t.vote_round_id=p_round))))
 ON CONFLICT DO NOTHING;
 INSERT INTO veinvite_multilevel_staging.settle_items_v2(network,round_id,wallet,kind)
 SELECT p_network,p_round,u.wallet,'ACTIVITY' FROM (
  SELECT m.wallet FROM veinvite_multilevel_staging.members_v2 m WHERE m.network=p_network AND m.first_round<=p_round
  UNION SELECT lower(x) FROM public.invitations i CROSS JOIN LATERAL unnest(ARRAY[i.invitee_wallet,i.inviter_wallet]) x
   WHERE i.activation_network=p_network AND i.status='COMPLETED' AND i.vote_round_id<=p_round
 ) u WHERE u.wallet ~ '^0x[0-9a-f]{40}$' AND NOT veinvite_multilevel_staging.barred_v2(p_network,u.wallet)
 ON CONFLICT DO NOTHING;
 -- Every upline's activity must be known before any event is reviewed.
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.settle_items_v2 WHERE network=p_network AND round_id=p_round
  AND kind='ACTIVITY' AND state IN ('PENDING','REVIEW')) THEN stage:='ACTIVITY';
 ELSE
  stage:='EVENTS';
  INSERT INTO veinvite_multilevel_staging.settle_items_v2(network,round_id,wallet,kind)
  SELECT p_network,p_round,a.wallet,'ACTIVE' FROM veinvite_multilevel_staging.settle_items_v2 a
  WHERE a.network=p_network AND a.round_id=p_round AND a.kind='ACTIVITY' AND a.state='DONE'
   AND EXISTS(SELECT FROM public.invitations i WHERE i.activation_network=p_network AND lower(i.invitee_wallet)=a.wallet
    AND i.status='COMPLETED' AND i.vote_round_id<p_round)
  ON CONFLICT DO NOTHING;
 END IF;
 SELECT jsonb_agg(jsonb_build_object('wallet',q.wallet,'kind',q.kind,'attempts',q.attempts,
   -- Settled by this ledger, so the earlier policy never marked it paid.
   'settled',EXISTS(SELECT FROM veinvite_multilevel_staging.verified_events e WHERE e.network=p_network
     AND e.actor_wallet=q.wallet AND e.event_kind='ONBOARDING' AND e.round_id<p_round),
   'status',m.status,'block',m.block,'originalBlock',m.original)) INTO items
 FROM (SELECT * FROM veinvite_multilevel_staging.settle_items_v2 i WHERE i.network=p_network AND i.round_id=p_round
  AND i.state IN ('PENDING','REVIEW') AND i.due<=clock_timestamp() AND (i.kind='ACTIVITY')=(stage='ACTIVITY')
  ORDER BY i.due,i.wallet LIMIT 24) q
 LEFT JOIN LATERAL (
  SELECT v.status,v.activation_block AS original,coalesce((SELECT max(t.attempt_start_block)
    FROM reward_admission_bridge.mission_retry_attempts_v1 t WHERE t.invitation_id=v.id AND t.network=p_network
     AND t.vote_round_id=p_round),v.activation_block) AS block
  FROM public.invitations v WHERE q.kind='ONBOARDING' AND v.activation_network=p_network
   AND lower(v.invitee_wallet)=q.wallet AND v.status IN ('COMPLETED','ACTIVATING')
  ORDER BY (v.status='COMPLETED' AND v.vote_round_id=p_round) DESC,v.activation_block DESC LIMIT 1) m ON true;
 IF items IS NULL THEN
  IF EXISTS(SELECT FROM veinvite_multilevel_staging.settle_items_v2 WHERE network=p_network AND round_id=p_round
   AND state IN ('PENDING','REVIEW')) THEN
   UPDATE veinvite_multilevel_staging.settle_rounds_v2 SET lease=NULL,lease_until=NULL WHERE network=p_network AND round_id=p_round;
   RETURN jsonb_build_object('phase','WAITING','round',p_round);
  END IF;
  RETURN jsonb_build_object('phase','PROMOTE','round',p_round,'lease',ticket);
 END IF;
 RETURN jsonb_build_object('phase','REVIEW','round',p_round,'lease',ticket,'stage',stage,'items',items,
  'firstRound',l.first_round,'firstBlock',l.first_block,'activated',l.activated);
END;
$$;

CREATE FUNCTION public.multilevel_preview_settle_graph_v2(p_network text,p_round bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object(
  'edges',coalesce((SELECT jsonb_agg(jsonb_build_object('edgeId',i.invite_code,'network',i.activation_network,
     'childWallet',lower(i.invitee_wallet),'sponsorWallet',lower(i.inviter_wallet),'effectiveBlock',i.activation_block)
     ORDER BY i.invite_code)
    FROM public.invitations i WHERE i.activation_network=p_network AND i.status='COMPLETED'
     AND i.vote_round_id<=p_round AND i.activation_block>0),'[]'::jsonb),
  'active',coalesce((SELECT jsonb_agg(a.wallet ORDER BY a.wallet) FROM veinvite_multilevel_staging.settle_items_v2 a
    WHERE a.network=p_network AND a.round_id=p_round AND a.kind='ACTIVITY' AND a.state='DONE'),'[]'::jsonb))
 WHERE veinvite_multilevel_staging.enabled_v2(p_network);
$$;

CREATE FUNCTION veinvite_multilevel_staging.hold_settle_lease_v2(net text,r bigint,ticket uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(net) THEN RAISE EXCEPTION 'DISABLED'; END IF;
 PERFORM 1 FROM veinvite_multilevel_staging.settle_rounds_v2 WHERE network=net AND round_id=r AND lease=ticket
  AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SETTLE_LEASE_LOST'; END IF;
END;
$$;

-- RETRY repeats after 2, 4, 8 … 30 minutes. REVIEW waits for a person and looks again every 30 minutes.
CREATE FUNCTION public.multilevel_preview_settle_result_v2(p_network text,p_round bigint,p_lease uuid,p_wallet text,
 p_kind text,p_state text,p_reason text,p_fingerprint text,p_revision bigint,p_observation jsonb,p_packet jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM veinvite_multilevel_staging.hold_settle_lease_v2(p_network,p_round,p_lease);
 IF p_state IS NULL OR p_state NOT IN ('DONE','EXCLUDED','REVIEW','RETRY') THEN RAISE EXCEPTION 'INVALID_RESULT'; END IF;
 UPDATE veinvite_multilevel_staging.settle_items_v2 SET
  state=CASE p_state WHEN 'RETRY' THEN 'PENDING' ELSE p_state END,reason=left(p_reason,200),attempts=attempts+1,
  due=clock_timestamp()+CASE p_state WHEN 'RETRY' THEN least(30,power(2,least(attempts+1,5)))*interval '1 minute'
   ELSE interval '30 minutes' END,
  fingerprint=CASE p_state WHEN 'DONE' THEN p_fingerprint END,revision=CASE p_state WHEN 'DONE' THEN p_revision END,
  observation=CASE p_state WHEN 'DONE' THEN p_observation END,packet=CASE p_state WHEN 'DONE' THEN p_packet END
 WHERE network=p_network AND round_id=p_round AND wallet=p_wallet AND kind=p_kind AND state IN ('PENDING','REVIEW');
 IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_RESULT'; END IF;
END;
$$;

CREATE FUNCTION public.multilevel_preview_settle_release_v2(p_network text,p_round bigint,p_lease uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE veinvite_multilevel_staging.settle_rounds_v2 SET lease=NULL,lease_until=NULL
 WHERE network=p_network AND round_id=p_round AND lease=p_lease;
$$;

-- All or nothing. Repeats the security check at the last moment, because ledger rows can never change.
CREATE FUNCTION public.multilevel_preview_settle_promote_v2(p_network text,p_round bigint,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE i record; stale bigint; n bigint; l record;
BEGIN
 PERFORM veinvite_multilevel_staging.hold_settle_lease_v2(p_network,p_round,p_lease);
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.settle_rounds_v2
  WHERE network=p_network AND round_id=p_round AND promoted IS NOT NULL) THEN
  RETURN jsonb_build_object('phase','SEAL','events',(SELECT count(*) FROM veinvite_multilevel_staging.verified_events
   WHERE network=p_network AND round_id=p_round));
 END IF;
 SELECT * INTO STRICT l FROM veinvite_multilevel_staging.launch_v2 WHERE network=p_network;
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.settle_items_v2
  WHERE network=p_network AND round_id=p_round AND state IN ('PENDING','REVIEW'))
 THEN RAISE EXCEPTION 'SETTLE_INCOMPLETE'; END IF;
 -- Someone barred since the check loses their own activity, which changes everyone below them.
 UPDATE veinvite_multilevel_staging.settle_items_v2 a SET state='EXCLUDED',reason='BARRED_BEFORE_SETTLEMENT',fingerprint=NULL
 WHERE a.network=p_network AND a.round_id=p_round AND a.kind='ACTIVITY' AND a.state='DONE'
  AND veinvite_multilevel_staging.barred_v2(p_network,a.wallet);
 GET DIAGNOSTICS stale=ROW_COUNT;
 IF stale>0 THEN
  UPDATE veinvite_multilevel_staging.settle_items_v2 SET state='PENDING',due=clock_timestamp(),reason='ACTIVITY_CHANGED'
  WHERE network=p_network AND round_id=p_round AND kind<>'ACTIVITY' AND state='DONE';
 END IF;
 UPDATE veinvite_multilevel_staging.settle_items_v2 q SET state='PENDING',due=clock_timestamp(),reason='REVIEW_CHANGED'
 WHERE q.network=p_network AND q.round_id=p_round AND q.kind<>'ACTIVITY' AND q.state='DONE'
  AND (veinvite_multilevel_staging.barred_v2(p_network,q.wallet) OR NOT EXISTS(
   SELECT FROM public.invitations v JOIN public.sybil_v2_referral_assessments s
    ON s.network=p_network AND s.invite_code=v.invite_code
   WHERE v.activation_network=p_network AND lower(v.invitee_wallet)=q.wallet AND v.status='COMPLETED'
    AND v.sybil_status='CLEAR' AND s.state='CLEAR' AND s.revision=q.revision));
 GET DIAGNOSTICS n=ROW_COUNT;
 IF stale+n>0 THEN RETURN jsonb_build_object('phase','RECHECK'); END IF;

 INSERT INTO veinvite_multilevel_staging.verified_round_activity(network,policy_version,round_id,wallet,
  chain_proof_fingerprint,review_reference)
 SELECT network,'multilevel-v1',round_id,wallet,fingerprint,'CHAIN:'||fingerprint
 FROM veinvite_multilevel_staging.settle_items_v2
 WHERE network=p_network AND round_id=p_round AND kind='ACTIVITY' AND state='DONE';
 n:=0;
 FOR i IN SELECT * FROM veinvite_multilevel_staging.settle_items_v2
  WHERE network=p_network AND round_id=p_round AND kind<>'ACTIVITY' AND state='DONE' ORDER BY kind,wallet
 LOOP
  -- The existing checks for observations and reviews still decide what is acceptable.
  PERFORM public.multilevel_preview_record_chain_observation_v1(p_network,p_round,i.wallet,i.kind,
   (i.packet->>'firstOnboardedRound')::bigint,(i.observation->>'dappRoundId')::bigint,i.fingerprint,
   (i.observation#>>'{verdict,eligible}')::boolean,i.observation);
  PERFORM public.multilevel_preview_record_review_packet_v1(p_network,p_round,i.wallet,i.fingerprint,
   i.packet#>>'{review,evidenceFingerprint}',i.packet->'review');
  INSERT INTO veinvite_multilevel_staging.verified_events(network,policy_version,round_id,event_key,event_kind,
   actor_wallet,first_onboarded_round_id,rewarded_dapp_round_id,proof_version,chain_proof_fingerprint,
   identity_clearance_ref,evidence)
  VALUES(p_network,'multilevel-v1',p_round,CASE i.kind WHEN 'ACTIVE' THEN 'ac_' ELSE 'on_' END||substr(i.wallet,3),i.kind,
   i.wallet,(i.packet->>'firstOnboardedRound')::bigint,(i.observation->>'dappRoundId')::bigint,'settle-v2',i.fingerprint,
   'REVIEW:'||(i.packet#>>'{review,evidenceFingerprint}'),
   jsonb_build_object('uplines',i.packet#>'{review,lineage,ancestors}')
    ||CASE WHEN i.packet#>>'{review,leaderOnly}'='true' THEN '{"leaderOnly":true}'::jsonb ELSE '{}'::jsonb END);
  n:=n+1;
 END LOOP;
 -- New people join the network once their first mission is confirmed.
 INSERT INTO veinvite_multilevel_staging.members_v2(network,wallet,inviter,first_round,country,chosen_language)
 SELECT DISTINCT p_network,lower(v.inviter_wallet),NULL::text,l.first_round-1,NULL::text,NULL::text FROM public.invitations v
 JOIN veinvite_multilevel_staging.settle_items_v2 q ON q.wallet=lower(v.invitee_wallet)
 WHERE q.network=p_network AND q.round_id=p_round AND q.kind='ONBOARDING' AND q.state='DONE'
  AND v.activation_network=p_network AND v.status='COMPLETED'
  AND NOT EXISTS(SELECT FROM public.invitations u WHERE u.activation_network=p_network AND u.status='COMPLETED'
   AND lower(u.invitee_wallet)=lower(v.inviter_wallet))
 ON CONFLICT DO NOTHING;
 INSERT INTO veinvite_multilevel_staging.members_v2(network,wallet,inviter,first_round,country,chosen_language)
 SELECT p_network,q.wallet,lower(v.inviter_wallet),p_round,
  CASE WHEN f.country_source IN ('TRUSTED_EDGE','OPERATOR_VERIFIED') AND f.country_code ~ '^[A-Z]{2}$' THEN f.country_code END,
  lower(g.language_code)
 FROM veinvite_multilevel_staging.settle_items_v2 q
 JOIN public.invitations v ON v.activation_network=p_network AND lower(v.invitee_wallet)=q.wallet AND v.status='COMPLETED'
 LEFT JOIN public.referral_activation_country_facts f ON f.source_invitation_id=v.id
 LEFT JOIN public.referral_activation_language_facts g ON g.source_invitation_id=v.id
 WHERE q.network=p_network AND q.round_id=p_round AND q.kind='ONBOARDING' AND q.state='DONE'
 -- Someone who invited others before joining gets their own inviter now. A known inviter never changes.
 ON CONFLICT(network,wallet) DO UPDATE SET inviter=EXCLUDED.inviter,first_round=EXCLUDED.first_round,
  country=EXCLUDED.country,chosen_language=EXCLUDED.chosen_language
  WHERE veinvite_multilevel_staging.members_v2.inviter IS NULL;
 UPDATE veinvite_multilevel_staging.settle_rounds_v2 SET promoted=clock_timestamp() WHERE network=p_network AND round_id=p_round;
 RETURN jsonb_build_object('phase','SEAL','events',n);
END;
$$;

CREATE OR REPLACE FUNCTION public.multilevel_preview_alarm_v2(p_network text,p_codes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous text[]; current_codes text[];
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_codes IS NULL OR cardinality(p_codes)>24
   OR EXISTS(SELECT FROM unnest(p_codes) x WHERE x IS NULL OR x NOT IN
   ('ROUND_NOT_OPEN','ROUND_FAILED','X_DISABLED','X_BUDGET_LIMIT','X_LINK_REQUIRED','X_UNAVAILABLE',
    'FUNDING_UNVERIFIED','HEALTH_UNAVAILABLE','PAYMENT_DELAY','X_REVIEW','EXPIRY_DELAY',
    'FACTS_DELAY','SETTLEMENT_REVIEW','SETTLEMENT_DELAY','SETTLEMENT_UNFUNDED'))
 THEN RAISE EXCEPTION 'INVALID_ALARM'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alarms-v2:'||p_network,0));
 p_codes:=array_remove(p_codes,'PAYMENT_DELAY');
 IF EXISTS(SELECT FROM veinvite_multilevel_staging.transfer_work_v2 w
    JOIN veinvite_multilevel_staging.transfers_v2 t USING(id)
    WHERE w.network=p_network AND t.created<=statement_timestamp()-interval '15 minutes')
 THEN p_codes:=array_append(p_codes,'PAYMENT_DELAY'); END IF;
 current_codes:=ARRAY(SELECT DISTINCT unnest(p_codes) ORDER BY 1);
 SELECT codes INTO previous FROM veinvite_multilevel_staging.worker_alarm_v2 WHERE network=p_network;
 INSERT INTO veinvite_multilevel_staging.worker_alarm_v2 VALUES(p_network,current_codes,clock_timestamp())
 ON CONFLICT(network) DO UPDATE SET codes=EXCLUDED.codes,checked_at=EXCLUDED.checked_at;
 RETURN jsonb_build_object('raised',ARRAY(SELECT unnest(current_codes) EXCEPT SELECT unnest(previous)),
  'resolved',ARRAY(SELECT unnest(previous) EXCEPT SELECT unnest(current_codes)));
END;
$$;

REVOKE ALL ON FUNCTION veinvite_multilevel_staging.start_v2(text,bigint,bigint,timestamptz),
 veinvite_multilevel_staging.barred_v2(text,text),veinvite_multilevel_staging.settle_round_v2(text),
 veinvite_multilevel_staging.hold_settle_lease_v2(text,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role;
DO $grants$ DECLARE f regprocedure; BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN
  ('multilevel_preview_windows_due_v2','multilevel_preview_window_v2','multilevel_preview_settle_status_v2',
   'multilevel_preview_settle_take_v2','multilevel_preview_settle_graph_v2','multilevel_preview_settle_result_v2',
   'multilevel_preview_settle_release_v2','multilevel_preview_settle_promote_v2','multilevel_preview_alarm_v2')
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END; $grants$;
COMMIT;
