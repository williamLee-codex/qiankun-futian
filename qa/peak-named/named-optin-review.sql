-- Rollback-only loopback acceptance adapter. Never install as a migration.
DO $$
BEGIN
 IF current_database() <> 'farm_peak_named_rollback_qa'
    OR session_user <> 'postgres' OR current_user <> session_user
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR to_regrole('farm_peak_qa_william_synthetic') IS NULL
    OR encode(sha256(convert_to(pg_get_functiondef('farm_v2_rank.set_test_achievement_entry(uuid,text,boolean)'::regprocedure),'UTF8')),'hex')
       IS DISTINCT FROM '5ab1cc355a68d732cdb479e3d78421c2de5c92ac1d7dbfbfdfccc6387d436574'
 THEN RAISE EXCEPTION 'PEAK_NAMED_QA_WRONG_SCOPE_OR_NATIVE_VERSION'; END IF;
END $$;
CREATE SCHEMA farm_peak_named_qa;
REVOKE ALL ON SCHEMA farm_peak_named_qa FROM PUBLIC;
CREATE TABLE farm_peak_named_qa.approved(
 request_id text PRIMARY KEY, actor_id uuid NOT NULL, achievement text NOT NULL,
 allow_entry boolean NOT NULL, done boolean NOT NULL DEFAULT false, awarded_place bigint
);
REVOKE ALL ON farm_peak_named_qa.approved FROM PUBLIC,farm_peak_qa_william_synthetic;
CREATE FUNCTION farm_peak_named_qa.forbid_commit() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'PEAK_NAMED_QA_MUST_ROLL_BACK' USING ERRCODE='P4242'; END $$;
REVOKE ALL ON FUNCTION farm_peak_named_qa.forbid_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER rollback_only AFTER INSERT ON farm_peak_named_qa.approved
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION farm_peak_named_qa.forbid_commit();
INSERT INTO farm_peak_named_qa.approved(request_id,actor_id,achievement,allow_entry)
 VALUES ('request-1','d7310000-0000-4000-8000-000000000001','farm_complete',true);
CREATE FUNCTION farm_peak_named_qa.set_entry(p_actor uuid,p_achievement text,p_allow boolean,p_request text)
 RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE authorized farm_peak_named_qa.approved%ROWTYPE; rank bigint;
BEGIN
 IF current_database() <> 'farm_peak_named_rollback_qa'
    OR session_user <> 'farm_peak_qa_william_synthetic'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR p_actor IS DISTINCT FROM 'd7310000-0000-4000-8000-000000000001'::uuid
 THEN RAISE EXCEPTION 'PEAK_NAMED_QA_UNAUTHORIZED' USING ERRCODE='42501'; END IF;
 SELECT * INTO authorized FROM farm_peak_named_qa.approved WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND OR (authorized.actor_id,authorized.achievement,authorized.allow_entry)
    IS DISTINCT FROM (p_actor,p_achievement,p_allow)
 THEN RAISE EXCEPTION 'PEAK_NAMED_QA_REQUEST_NOT_APPROVED' USING ERRCODE='42501'; END IF;
 IF authorized.done THEN RETURN authorized.awarded_place; END IF;
 PERFORM farm_v2_rank.require_fresh_snapshots();
 PERFORM pg_advisory_xact_lock(1712211002,17408);
 IF NOT EXISTS (SELECT FROM farm_v2_rank.participants WHERE member_id=p_actor AND is_test)
    OR NOT EXISTS (SELECT FROM farm_v2_rank.peak_capture_control WHERE capture_enabled AND go_live_at<=clock_timestamp())
    OR NOT EXISTS (SELECT FROM farm_v2_rank.achievement_facts WHERE member_id=p_actor AND achievement_key=p_achievement AND source_key='synthetic-fixture')
 THEN RAISE EXCEPTION 'PEAK_NAMED_QA_NO_VERIFIED_FIXTURE' USING ERRCODE='42501'; END IF;
 -- No acquisition, Workshop permit, mail, or real rewards exist in this harness.
 -- The native award/eligibility logic runs only on preloaded synthetic data.
 rank:=farm_v2_rank.set_test_achievement_entry(p_actor,p_achievement,p_allow);
 UPDATE farm_peak_named_qa.approved SET done=true,awarded_place=rank WHERE request_id=p_request;
 RETURN rank;
END $$;
REVOKE ALL ON FUNCTION farm_peak_named_qa.set_entry(uuid,text,boolean,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA farm_peak_named_qa TO farm_peak_qa_william_synthetic;
GRANT EXECUTE ON FUNCTION farm_peak_named_qa.set_entry(uuid,text,boolean,text) TO farm_peak_qa_william_synthetic;
