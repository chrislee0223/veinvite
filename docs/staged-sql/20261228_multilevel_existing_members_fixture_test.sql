-- Disposable database only. Synthetic wallets, always rolled back.
-- Invites finished before the first five-level round stay in the rankings, each person once.
BEGIN;
SET LOCAL search_path=veinvite_multilevel_staging,public,pg_catalog;
CREATE FUNCTION pg_temp.w(x text) RETURNS text LANGUAGE sql AS $$ SELECT '0x'||repeat(x,40) $$;
SELECT start_v2('testnet-staging',100,600,now()-interval '3 days');
INSERT INTO pool_windows_v2 VALUES('testnet-staging',100,now()-interval '1 day',now()+interval '6 days',0);
-- a invited b and c before the change. b joined first, and c was never paid. b invited d in this round.
INSERT INTO public.invitations(id,invite_code,activation_network,inviter_wallet,invitee_wallet,status,reward_status,sybil_status,
 activation_block,activated_at,vote_round_id) VALUES
 (9401,'KKK4444','testnet-staging',pg_temp.w('a'),pg_temp.w('b'),'COMPLETED','PAID','CLEAR',100,now()-interval '90 days',90),
 (9402,'LLL4444','testnet-staging',pg_temp.w('a'),pg_temp.w('c'),'COMPLETED','ELIGIBLE','CLEAR',110,now()-interval '80 days',91),
 (9403,'MMM4444','testnet-staging',pg_temp.w('b'),pg_temp.w('d'),'COMPLETED','PENDING','CLEAR',610,now()-interval '2 days',100);
SELECT refresh_facts_v2();
DO $$ DECLARE got text; BEGIN
 IF NOT facts_ready_v2('testnet-staging',100) THEN RAISE EXCEPTION 'NOT_READY'; END IF;
 IF EXISTS(SELECT FROM member_source_v2 GROUP BY network,wallet HAVING count(*)>1) THEN RAISE EXCEPTION 'TWICE'; END IF;
 SELECT string_agg(concat_ws('|',left(wallet,3),left(inviter,3),first_round),' ' ORDER BY wallet) INTO got
  FROM member_source_v2 WHERE network='testnet-staging';
 IF got IS DISTINCT FROM '0xa|99 0xb|0xa|90 0xd|0xb|100' THEN RAISE EXCEPTION 'MEMBERS %',got; END IF;
 SELECT string_agg(concat_ws(':',left(r->>'id',3),r->>'invited'),' ' ORDER BY r->>'id') INTO got
  FROM jsonb_array_elements(public.multilevel_preview_ranks_v2('testnet-staging',false,true,'invited',0)->'rows') r
  WHERE (r->>'invited')::int>0;
 IF got IS DISTINCT FROM '0xa:1 0xb:1' THEN RAISE EXCEPTION 'RANKS %',got; END IF;
 IF has_table_privilege('service_role','veinvite_multilevel_staging.member_source_v2','SELECT') THEN RAISE EXCEPTION 'SOURCE_ACCESS'; END IF;
END $$;
ROLLBACK;
