-- Stage after 20270103_multilevel_one_share_preview_v2. Never run against an unreviewed schema.
-- Rollback: turn VEINVITE_X_SHARE_WITHOUT_CONNECTION off first. Keep this migration installed while any
-- connectionless offers are pending; existing checks continue with new participation disabled. Preserve the new records.
-- Only on an empty disposable database can these objects be removed (types/signatures below):
-- drop the three connectionless triggers, two public RPCs, private functions and then the three private tables.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF to_regclass('veinvite_multilevel_staging.connectionless_x_offers_v1') IS NOT NULL
   OR to_regclass('veinvite_multilevel_staging.connectionless_x_owners_v1') IS NOT NULL
   OR to_regclass('veinvite_multilevel_staging.connectionless_x_empty_v1') IS NOT NULL
   OR to_regprocedure('public.multilevel_preview_connectionless_state_v1(text,text)') IS NOT NULL
 THEN RAISE EXCEPTION 'CONNECTIONLESS_SHARE_ALREADY_INSTALLED'; END IF;
 IF to_regclass('veinvite_multilevel_staging.offers_v2') IS NULL
   OR to_regclass('veinvite_multilevel_staging.x_evidence_v2') IS NULL
   OR to_regclass('veinvite_multilevel_staging.wallet_claims_v2') IS NULL
   OR to_regclass('public.reward_x_promotion_x_identities') IS NULL
   OR to_regclass('public.reward_x_promotion_oauth_proofs') IS NULL
   OR to_regprocedure('public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)') IS NULL
   OR to_regprocedure('public.multilevel_preview_share_searched_v2(text,uuid,uuid[])') IS NULL
   OR to_regprocedure('public.multilevel_preview_list_wallet_v2(text,text)') IS NULL
   OR to_regprocedure('veinvite_multilevel_staging.guard_legacy_post_v2()') IS NULL
 THEN RAISE EXCEPTION 'CONNECTIONLESS_SHARE_SCHEMA_DRIFT'; END IF;
 IF NOT veinvite_multilevel_staging.enabled_v2('testnet') OR veinvite_multilevel_staging.enabled_v2('mainnet')
 THEN RAISE EXCEPTION 'STAGING_ONLY'; END IF;
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='veinvite_multilevel_staging.offers_v2'::regclass
        AND conname='offers_v2_category_check' AND pg_get_constraintdef(oid) LIKE '%''round''%')
   OR position('o.opened+interval' IN pg_get_functiondef('public.multilevel_preview_share_check_v2(text,text,uuid,text,text,text,timestamptz,uuid)'::regprocedure))=0
   OR position('BASE_PAYMENT_NOT_FINAL' IN pg_get_functiondef('veinvite_multilevel_staging.enqueue_v2()'::regprocedure))=0
   OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='veinvite_multilevel_staging.offers_v2'::regclass
        AND tgname='legacy_post_guard_v2' AND tgenabled='O')
 THEN RAISE EXCEPTION 'CONNECTIONLESS_SHARE_SOURCE_DRIFT'; END IF;
END;
$guard$;
LOCK TABLE public.reward_x_promotion_x_identities, public.reward_x_promotion_oauth_proofs,
 veinvite_multilevel_staging.offers_v2 IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE veinvite_multilevel_staging.connectionless_x_offers_v1(
 token uuid PRIMARY KEY REFERENCES veinvite_multilevel_staging.offers_v2(token),
 author text CHECK(author ~ '^[0-9]{1,32}$'),
 submitted text CHECK(submitted ~ '^[0-9]{1,32}$'),
 candidate text CHECK(candidate ~ '^[0-9]{1,32}$'),
 rejected boolean NOT NULL DEFAULT false,
 share_mode text CHECK(share_mode IN ('paste','search'))
);
CREATE TABLE veinvite_multilevel_staging.connectionless_x_owners_v1(
 network text NOT NULL,
 author text NOT NULL CHECK(author ~ '^[0-9]{1,32}$'),
 wallet text NOT NULL CHECK(wallet ~ '^0x[0-9a-f]{40}$'),
 PRIMARY KEY(network,author)
);
CREATE TABLE veinvite_multilevel_staging.connectionless_x_empty_v1(
 token uuid NOT NULL REFERENCES veinvite_multilevel_staging.offers_v2(token),
 kind text NOT NULL CHECK(kind IN ('EMPTY_PASTE','EMPTY_SEARCH')),
 scan uuid NOT NULL,
 observed timestamptz NOT NULL,
 PRIMARY KEY(token,scan)
);
ALTER TABLE veinvite_multilevel_staging.connectionless_x_offers_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.connectionless_x_owners_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE veinvite_multilevel_staging.connectionless_x_empty_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON veinvite_multilevel_staging.connectionless_x_offers_v1,
 veinvite_multilevel_staging.connectionless_x_owners_v1,veinvite_multilevel_staging.connectionless_x_empty_v1
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION veinvite_multilevel_staging.connectionless_x_owner_v1(net text,who text,acct text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_x_account:'||net||':'||acct,0));
 IF EXISTS(SELECT FROM public.reward_x_promotion_x_identities WHERE network=net AND x_author_id=acct AND recipient_wallet<>who)
   OR EXISTS(SELECT FROM public.reward_x_promotion_oauth_proofs WHERE network=net AND x_author_id=acct AND recipient_wallet<>who)
 THEN RAISE unique_violation USING MESSAGE='X_ACCOUNT_ALREADY_USED'; END IF;
 INSERT INTO veinvite_multilevel_staging.connectionless_x_owners_v1(network,author,wallet)
 VALUES(net,acct,who) ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT FROM veinvite_multilevel_staging.connectionless_x_owners_v1 WHERE network=net AND author=acct AND wallet=who)
 THEN RAISE unique_violation USING MESSAGE='X_ACCOUNT_ALREADY_USED'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.connectionless_x_owner_v1(text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION veinvite_multilevel_staging.connectionless_x_identity_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_x_wallet:'||NEW.network||':'||NEW.recipient_wallet,0));
 PERFORM veinvite_multilevel_staging.connectionless_x_owner_v1(NEW.network,NEW.recipient_wallet,NEW.x_author_id);
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.connectionless_x_identity_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER connectionless_x_identity_guard_v1 AFTER INSERT OR UPDATE OF network,recipient_wallet,x_author_id
 ON public.reward_x_promotion_x_identities FOR EACH ROW
 EXECUTE FUNCTION veinvite_multilevel_staging.connectionless_x_identity_guard_v1();
CREATE TRIGGER connectionless_x_proof_guard_v1 AFTER INSERT OR UPDATE OF network,recipient_wallet,x_author_id
 ON public.reward_x_promotion_oauth_proofs FOR EACH ROW
 EXECUTE FUNCTION veinvite_multilevel_staging.connectionless_x_identity_guard_v1();

-- Disabling the feature never silently forfeits a previously submitted or unresolved post.
CREATE FUNCTION veinvite_multilevel_staging.connectionless_x_return_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.state='RETURNED' AND NEW.return_reason='UNSHARED' AND EXISTS(
   SELECT FROM veinvite_multilevel_staging.connectionless_x_offers_v1 s
   WHERE s.token=NEW.token AND (s.submitted IS NOT NULL OR s.candidate IS NOT NULL OR s.author IS NOT NULL))
   AND NOT EXISTS(SELECT FROM public.reward_x_promotion_oauth_proofs
                WHERE network=NEW.network AND recipient_wallet=NEW.wallet)
 THEN RAISE EXCEPTION 'CONNECTIONLESS_SHARE_PENDING'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION veinvite_multilevel_staging.connectionless_x_return_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER connectionless_x_return_guard_v1 BEFORE UPDATE OF state ON veinvite_multilevel_staging.offers_v2
 FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION veinvite_multilevel_staging.connectionless_x_return_guard_v1();

CREATE FUNCTION public.multilevel_preview_connectionless_check_v1(
 p_network text,p_wallet text,p_token uuid,p_kind text,p_scan uuid,
 p_post text,p_author text,p_created timestamptz,p_binding text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o record; s veinvite_multilevel_staging.connectionless_x_offers_v1%ROWTYPE;
 t timestamptz; deadline timestamptz; result text; connected text;
BEGIN
 IF NOT veinvite_multilevel_staging.enabled_v2(p_network) OR p_kind IS NULL
   OR p_kind NOT IN ('SUBMIT','SUBMIT_SEARCH','CANDIDATE','REJECT','PUBLIC','PRIVATE','EDITED','EMPTY_PASTE','EMPTY_SEARCH')
 THEN RETURN 'UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('veinvite_x_wallet:'||p_network||':'||p_wallet,0));
 SELECT a.*,c.confirmed INTO o FROM veinvite_multilevel_staging.offers_v2 a
 JOIN veinvite_multilevel_staging.wallet_claims_v2 c USING(network,round_id,wallet)
 WHERE a.network=p_network AND a.wallet=p_wallet AND a.token=p_token FOR UPDATE OF a;
 IF NOT FOUND THEN RETURN 'UNAVAILABLE'; END IF;
 IF o.state IN ('VERIFIED','RETURNED') THEN RETURN o.state; END IF;
 t:=clock_timestamp(); deadline:=o.opened+interval '24 hours';
 IF p_scan IS NOT NULL AND (o.scan_id IS DISTINCT FROM p_scan OR o.checked IS NULL OR o.checked<t-interval '15 minutes')
 THEN RETURN 'RETRY'; END IF;
 SELECT * INTO s FROM veinvite_multilevel_staging.connectionless_x_offers_v1 WHERE token=o.token;
 SELECT x_author_id INTO connected FROM public.reward_x_promotion_oauth_proofs
 WHERE network=p_network AND recipient_wallet=p_wallet;
 IF p_kind IN ('SUBMIT','SUBMIT_SEARCH') THEN
   IF o.state='HOLDING' THEN RETURN CASE WHEN o.post_id=p_post THEN 'HOLDING' ELSE 'INVALID_POST' END; END IF;
   IF t>=deadline+interval '1 hour' THEN RETURN 'WINDOW_CLOSED'; END IF;
   IF connected IS NOT NULL OR p_scan IS NOT NULL OR p_post IS NULL OR p_post !~ '^[0-9]{1,32}$'
   THEN RETURN 'INVALID_POST'; END IF;
   INSERT INTO veinvite_multilevel_staging.connectionless_x_offers_v1 AS current_offer(token,submitted,rejected,share_mode)
   VALUES(o.token,p_post,false,CASE WHEN p_kind='SUBMIT_SEARCH' THEN 'search' ELSE 'paste' END)
   ON CONFLICT(token) DO UPDATE SET submitted=EXCLUDED.submitted,rejected=false,
     share_mode=CASE WHEN current_offer.share_mode='search' THEN 'search' ELSE EXCLUDED.share_mode END;
   RETURN 'REGISTERED';
 ELSIF p_kind='CANDIDATE' THEN
   IF o.state<>'OFFERED' OR connected IS NOT NULL OR p_post IS NULL OR p_post !~ '^[0-9]{1,32}$'
     OR s.submitted=p_post THEN RETURN 'RETRY'; END IF;
   INSERT INTO veinvite_multilevel_staging.connectionless_x_offers_v1 AS current_offer(token,candidate,share_mode)
   VALUES(o.token,p_post,'search') ON CONFLICT(token) DO UPDATE SET
     candidate=coalesce(current_offer.candidate,EXCLUDED.candidate),share_mode='search';
   RETURN 'RETRY';
 ELSIF p_kind='REJECT' THEN
   IF o.state='HOLDING' THEN RETURN 'HOLDING'; END IF;
   IF o.state<>'OFFERED' OR p_post IS NULL OR p_post !~ '^[0-9]{1,32}$' THEN RETURN 'RETRY'; END IF;
   UPDATE veinvite_multilevel_staging.connectionless_x_offers_v1
     SET rejected=CASE WHEN submitted=p_post THEN true ELSE rejected END,
       submitted=CASE WHEN submitted=p_post THEN NULL ELSE submitted END,
       candidate=CASE WHEN candidate=p_post THEN NULL ELSE candidate END
     WHERE token=o.token AND (submitted=p_post OR candidate=p_post);
   RETURN 'INVALID_POST';
 ELSIF p_kind IN ('EMPTY_PASTE','EMPTY_SEARCH') THEN
   IF p_scan IS NULL OR o.state<>'OFFERED' OR o.post_id IS NOT NULL OR o.checked<deadline+interval '1 hour'
     OR connected IS NOT NULL OR s.author IS NOT NULL OR s.submitted IS NOT NULL OR s.candidate IS NOT NULL
     OR EXISTS(SELECT FROM public.reward_x_promotion_x_identities WHERE network=p_network AND recipient_wallet=p_wallet)
     OR (p_kind='EMPTY_SEARCH' AND o.searched IS DISTINCT FROM o.checked)
     OR EXISTS(SELECT FROM veinvite_multilevel_staging.x_evidence_v2 WHERE token=o.token AND kind IN ('PUBLIC','CANDIDATE'))
   THEN RETURN 'RETRY'; END IF;
   INSERT INTO veinvite_multilevel_staging.connectionless_x_empty_v1 VALUES(o.token,p_kind,p_scan,o.checked) ON CONFLICT DO NOTHING;
   IF NOT FOUND OR o.confirmed IS NULL OR NOT EXISTS(
     SELECT FROM veinvite_multilevel_staging.connectionless_x_empty_v1
     WHERE token=o.token AND kind=p_kind AND scan<>p_scan AND observed<=o.checked-interval '1 hour')
   THEN RETURN 'RETRY'; END IF;
   UPDATE veinvite_multilevel_staging.offers_v2 SET state='RETURNED',return_reason='UNSHARED' WHERE token=o.token;
   RETURN 'RETURNED';
 END IF;

 IF p_author IS NULL OR p_author !~ '^[0-9]{1,32}$' OR p_binding IS NULL OR p_binding !~ '^[a-f0-9]{64}$'
 THEN RETURN 'INVALID_POST'; END IF;
 IF o.state='HOLDING' THEN
   IF s.author IS DISTINCT FROM p_author THEN RETURN 'INVALID_POST'; END IF;
   RETURN public.multilevel_preview_share_check_v2(p_network,p_wallet,p_token,p_binding,p_kind,p_post,p_created,p_scan);
 END IF;
 IF p_kind<>'PUBLIC' OR s.author IS NOT NULL OR (connected IS NOT NULL AND connected<>p_author)
   OR (s.submitted IS NOT NULL AND s.submitted IS DISTINCT FROM p_post)
 THEN RETURN 'INVALID_POST'; END IF;

 -- A successfully registered post is the first time an author becomes fixed for this offer.
 PERFORM veinvite_multilevel_staging.connectionless_x_owner_v1(p_network,p_wallet,p_author);
 result:=public.multilevel_preview_share_check_v2(p_network,p_wallet,p_token,p_binding,p_kind,p_post,p_created,p_scan);
 IF result<>'HOLDING' THEN
   -- Roll back the new ownership reservation if the existing observer did not accept the post.
   RAISE EXCEPTION USING ERRCODE='VX001',MESSAGE=result;
 END IF;
 INSERT INTO veinvite_multilevel_staging.connectionless_x_offers_v1(token,author)
 VALUES(o.token,p_author) ON CONFLICT(token) DO UPDATE SET author=EXCLUDED.author;
 RETURN result;
EXCEPTION WHEN unique_violation THEN RETURN 'INVALID_POST';
 WHEN SQLSTATE 'VX001' THEN RETURN SQLERRM;
END;
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_connectionless_check_v1(text,text,uuid,text,uuid,text,text,timestamptz,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_connectionless_check_v1(text,text,uuid,text,uuid,text,text,timestamptz,text) TO service_role;

CREATE FUNCTION public.multilevel_preview_connectionless_state_v1(p_network text,p_wallet text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN to_regprocedure('public.multilevel_preview_connectionless_check_v1(text,text,uuid,text,uuid,text,text,timestamptz,text)') IS NULL
    OR NOT has_function_privilege('service_role','public.multilevel_preview_connectionless_check_v1(text,text,uuid,text,uuid,text,text,timestamptz,text)','EXECUTE')
   THEN NULL ELSE jsonb_build_object('version',2,'offers',coalesce(jsonb_agg(jsonb_build_object(
   'token',o.token,'author',s.author,'submitted',s.submitted,'candidate',s.candidate,'mode',s.share_mode,
   'rejected',coalesce(s.rejected,false),'checked',o.checked IS NOT NULL)),'[]'::jsonb)) END
 FROM veinvite_multilevel_staging.offers_v2 o
 LEFT JOIN veinvite_multilevel_staging.connectionless_x_offers_v1 s USING(token)
 WHERE o.network=p_network AND o.wallet=p_wallet AND o.state IN ('OFFERED','HOLDING')
   AND veinvite_multilevel_staging.enabled_v2(p_network);
$$;
REVOKE ALL ON FUNCTION public.multilevel_preview_connectionless_state_v1(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.multilevel_preview_connectionless_state_v1(text,text) TO service_role;
COMMIT;
