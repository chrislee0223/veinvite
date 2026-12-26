-- Disposable database only. Synthetic wallets, always rolled back.
-- One running round: provisional results appear, then settlement replaces them.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
CREATE FUNCTION pg_temp.w(x text) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||repeat(x,40) $$;
CREATE FUNCTION pg_temp.board(a boolean DEFAULT false) RETURNS text LANGUAGE sql AS $$
 SELECT string_agg(concat_ws(':',substr(r->>'id',3,1),r->>'invited',r->>'active',r->>'total',r->>'pending'),' ' ORDER BY (r->>'rank')::int,r->>'id')
 FROM jsonb_array_elements(public.multilevel_preview_ranks_v2('testnet-staging',false,a,'total',0)->'rows') r $$;
CREATE FUNCTION pg_temp.expect(label text,got text,want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: % instead of %',label,got,want; END IF; END $$;

DO $$ BEGIN
 IF public.multilevel_preview_live_due_v2('testnet-staging') IS NOT NULL THEN RAISE EXCEPTION 'RAN_BEFORE_LAUNCH'; END IF;
END $$;
SELECT start_v2('testnet-staging',100,600,now()-interval '3 days');
INSERT INTO pool_windows_v2 VALUES('testnet-staging',100,now()-interval '1 day',now()+interval '6 days',0);
-- a: root without a joining record. b: earlier member under a. c, d: joined this round. d began before the change.
-- e: restricted. g: blocked by review. h: still on the mission. i: other network.
INSERT INTO members_v2(network,wallet,inviter,first_round) VALUES('testnet-staging',pg_temp.w('b'),pg_temp.w('a'),90);
INSERT INTO public.invitations(id,invite_code,activation_network,inviter_wallet,invitee_wallet,status,reward_status,sybil_status,
 activation_block,activated_at,vote_round_id) VALUES
 (9201,'AAA3333','testnet-staging',pg_temp.w('b'),pg_temp.w('c'),'COMPLETED','PENDING','CLEAR',610,now()-interval '2 days',100),
 (9202,'BBB3333','testnet-staging',pg_temp.w('f'),pg_temp.w('d'),'COMPLETED','PENDING','PENDING',500,now()-interval '9 days',100),
 (9203,'CCC3333','testnet-staging',pg_temp.w('b'),pg_temp.w('e'),'COMPLETED','PENDING','CLEAR',610,now()-interval '2 days',100),
 (9204,'DDD3333','testnet-staging',pg_temp.w('b'),pg_temp.w('7'),'COMPLETED','PENDING','BLOCKED',610,now()-interval '2 days',100),
 (9205,'EEE3333','testnet-staging',pg_temp.w('b'),pg_temp.w('8'),'ACTIVATING','PENDING','PENDING',610,now()-interval '2 days',NULL),
 (9206,'FFF3333','testnet',pg_temp.w('b'),pg_temp.w('9'),'COMPLETED','PENDING','CLEAR',610,now()-interval '2 days',100),
 (9207,'GGG3333','testnet-staging',pg_temp.w('a'),pg_temp.w('b'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90);
INSERT INTO public.sybil_v2_wallet_restrictions(network,wallet_address,status) VALUES('testnet-staging',pg_temp.w('e'),'ACTIVE');
INSERT INTO public.referral_activation_country_facts(source_invitation_id,country_code,country_source) VALUES(9201,'KR','TRUSTED_EDGE');

DO $$ DECLARE due jsonb; s jsonb; BEGIN
 due:=public.multilevel_preview_live_due_v2('testnet-staging');
 PERFORM pg_temp.expect('DUE',(SELECT string_agg(substr(x,3,1),'' ORDER BY x) FROM jsonb_array_elements_text(due->'wallets') x),'bcdf');
 PERFORM public.multilevel_preview_live_result_v2('testnet-staging',100,
  ARRAY[pg_temp.w('b'),pg_temp.w('c'),pg_temp.w('d'),pg_temp.w('f')],ARRAY[pg_temp.w('b'),pg_temp.w('c')]);
 PERFORM pg_temp.expect('DUE_AGAIN',public.multilevel_preview_live_due_v2('testnet-staging')->>'wallets','[]');
 -- A later look can add activity, never remove it.
 UPDATE live_activity_v2 SET checked=now()-interval '2 hours';
 PERFORM pg_temp.expect('ONLY_INACTIVE',(SELECT string_agg(substr(x,3,1),'' ORDER BY x) FROM jsonb_array_elements_text(
  public.multilevel_preview_live_due_v2('testnet-staging')->'wallets') x),'df');
 PERFORM public.multilevel_preview_live_result_v2('testnet-staging',100,ARRAY[pg_temp.w('b')],'{}');
 PERFORM pg_temp.expect('REFRESH',public.multilevel_preview_facts_v2('testnet-staging'),'REFRESHED');
 -- b and f tie with one success each. A person joining this round counts as a success, not yet as activity.
 PERFORM pg_temp.expect('ROUND',pg_temp.board(),'b:1:0 f:1:0');
 s:=public.multilevel_preview_stats_v2('testnet-staging',pg_temp.w('a'),true);
 PERFORM pg_temp.expect('NETWORK',concat_ws(',',s#>>'{levels,0,active}',s#>>'{levels,1,total}',s->>'qualified'),'1,1,false');
 PERFORM pg_temp.expect('QUALIFIED',public.multilevel_preview_stats_v2('testnet-staging',pg_temp.w('b'),true)->>'qualified','true');
 PERFORM pg_temp.expect('SUCCESSES',public.multilevel_preview_pool_v2('testnet-staging')->>'successes','1');
 PERFORM pg_temp.expect('COUNTRY',(SELECT string_agg(concat_ws(':',r->>'id',r->>'invited'),' ' ORDER BY r->>'id')
  FROM jsonb_array_elements(public.multilevel_preview_ranks_v2('testnet-staging',true,false,'invited',0)->'rows') r),'KR:1 Unknown:1');
 BEGIN
  PERFORM public.multilevel_preview_live_result_v2('testnet-staging',100,'{}',ARRAY[pg_temp.w('b')]); RAISE EXCEPTION 'ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INVALID_RESULT' THEN RAISE; END IF; END;
 -- Settled: the verified rows alone decide, and the provisional activity of b was not confirmed.
 INSERT INTO settle_rounds_v2(network,round_id,promoted) VALUES('testnet-staging',100,now());
 INSERT INTO members_v2(network,wallet,inviter,first_round) VALUES('testnet-staging',pg_temp.w('c'),pg_temp.w('b'),100);
 PERFORM refresh_facts_v2();
 PERFORM pg_temp.expect('SETTLED',pg_temp.board(),'b:1:0');
 PERFORM pg_temp.expect('SETTLED_ACTIVITY',public.multilevel_preview_stats_v2('testnet-staging',pg_temp.w('a'),false)#>>'{levels,0,active}','0');
END $$;

CREATE FUNCTION pg_temp.arrived() RETURNS text LANGUAGE sql AS $$
 -- 'null' until the later file adds the field.
 SELECT coalesce(public.multilevel_preview_list_wallet_v2('testnet-staging',pg_temp.w('b'))->0->>'arrived','null'); $$;
CREATE FUNCTION pg_temp.arrives() RETURNS boolean LANGUAGE sql AS $$
 SELECT pg_get_functiondef('public.multilevel_preview_list_wallet_v2(text,text)'::regprocedure) LIKE '%''arrived''%'; $$;
-- A paid claim shows at once, disappears if the chain drops it, and is not added twice when final.
INSERT INTO wallet_rounds_v2(network,round_id,opens,closes) VALUES('testnet-staging',99,now()-interval '1 day',now()+interval '6 days');
INSERT INTO wallet_claims_v2(network,round_id,wallet,gross,deducted,base,held,breakdown,requested) VALUES('testnet-staging',99,pg_temp.w('b'),
 1000,0,900,100,'[{"category":"active","baseClaimWei":"900"}]',now()-interval '5 minutes');
INSERT INTO transfers_v2(id,network,round_id,wallet,leg,amount,created) VALUES
 ('00000000-0000-4000-8000-000000000001','testnet-staging',99,pg_temp.w('b'),'BASE',900,now()-interval '5 minutes');
INSERT INTO journal_v2 VALUES('00000000-0000-4000-8000-000000000001','0x'||repeat('1',64),'0xab',pg_temp.w('0'),repeat('2',64),1);
UPDATE transfer_work_v2 SET lease='00000000-0000-4000-8000-00000000000a' WHERE id='00000000-0000-4000-8000-000000000001';
DO $$ DECLARE k text:='00000000-0000-4000-8000-000000000001'; l uuid:='00000000-0000-4000-8000-00000000000a'; tx text:='0x'||repeat('1',64); BEGIN
 PERFORM pg_temp.expect('UNPAID',pg_temp.board(true),'b:1:0:0:false');
 IF pg_temp.arrives() THEN PERFORM pg_temp.expect('NOT_ARRIVED',pg_temp.arrived(),'false'); END IF;
 PERFORM pg_temp.expect('WRONG_LEASE',public.multilevel_preview_payment_seen_v2('testnet-staging',k,gen_random_uuid(),tx,pg_temp.w('b'),900,50)::text,'false');
 PERFORM pg_temp.expect('WRONG_AMOUNT',public.multilevel_preview_payment_seen_v2('testnet-staging',k,l,tx,pg_temp.w('b'),901,50)::text,'false');
 PERFORM public.multilevel_preview_payment_seen_v2('testnet-staging',k,l,tx,pg_temp.w('b'),900,50);
 PERFORM pg_temp.expect('PROVISIONAL',pg_temp.board(true),'b:1:0:900:true');
 IF pg_temp.arrives() THEN PERFORM pg_temp.expect('ARRIVED',pg_temp.arrived(),'true'); END IF;
 PERFORM public.multilevel_preview_payment_seen_v2('testnet-staging',k,l,tx,pg_temp.w('b'),900,NULL);
 PERFORM pg_temp.expect('DROPPED',pg_temp.board(true),'b:1:0:0:false');
 IF pg_temp.arrives() THEN PERFORM pg_temp.expect('GONE',pg_temp.arrived(),'false'); END IF;
 PERFORM public.multilevel_preview_payment_seen_v2('testnet-staging',k,l,tx,pg_temp.w('b'),900,51);
 UPDATE wallet_claims_v2 SET confirmed=now(),receipt=tx WHERE network='testnet-staging' AND round_id=99;
 PERFORM pg_temp.expect('FINAL',pg_temp.board(true),'b:1:0:900:false');
 IF pg_temp.arrives() THEN PERFORM pg_temp.expect('FINAL_CARD',pg_temp.arrived(),'false'); END IF;
 IF has_function_privilege('authenticated','public.multilevel_preview_live_result_v2(text,bigint,text[],text[])','EXECUTE')
  OR has_table_privilege('service_role','veinvite_multilevel_staging.member_source_v2','SELECT')
  OR NOT has_function_privilege('service_role','public.multilevel_preview_live_due_v2(text)','EXECUTE') THEN RAISE EXCEPTION 'LIVE_ACCESS'; END IF;
END $$;
ROLLBACK;
