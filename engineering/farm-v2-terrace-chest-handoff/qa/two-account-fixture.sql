BEGIN;
SELECT set_config('farm664bagweb.mode','web-bag-protected-37973daf',true),
set_config('farm_v2.terrace_isolated','synthetic-proof-only',true),set_config('farm664b_boxes.qa','disposable',true);
INSERT INTO farm664b_farm.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES
 ('51000000-0000-4000-8000-000000000089','{}','{}','{}','{"owned":[]}','{}');
SELECT farm664b_boxes.award_seeded('51000000-0000-4000-8000-000000000088','61000000-0000-4000-8000-000000000001','rank',1::smallint,'F',0,7500,0,0);
SELECT farm664b_boxes.award_seeded('51000000-0000-4000-8000-000000000089','61000000-0000-4000-8000-000000000002','rank',1::smallint,'F',0,0,0,0);
CREATE FUNCTION farm664b_api.chest_account_case(p_actor uuid,p_id uuid,p_tier text,p_count integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF p_actor IS NULL OR p_actor NOT IN ('51000000-0000-4000-8000-000000000088','51000000-0000-4000-8000-000000000089')
 THEN RAISE EXCEPTION 'ONLY_SYNTHETIC_FIXTURE_ACCOUNTS'; END IF;
 PERFORM set_config('farm664bagweb.mode','web-bag-protected-37973daf',true);
 PERFORM set_config('farm_v2.terrace_isolated','synthetic-proof-only',true);
 PERFORM set_config('farm664b_boxes.qa','disposable',true);
 IF NOT farm664b_gate.allowed() THEN RAISE EXCEPTION 'TEST_DATABASE_ONLY'; END IF;
 IF p_id IS NULL AND p_tier IS NULL AND p_count IS NULL THEN
   RETURN jsonb_build_object('status','ok','sealed',farm664b_boxes.bag_summary(p_actor));
 END IF;
 RETURN farm664b_tap.open_into_farm(p_actor,p_id,p_tier,p_count);
END $fn$;
REVOKE ALL ON FUNCTION farm664b_api.chest_account_case(uuid,uuid,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION farm664b_api.chest_account_case(uuid,uuid,text,integer) TO farm_terrace_664_bagweb;
ALTER ROLE farm_terrace_664_bagweb WITH LOGIN VALID UNTIL '2099-01-01';
COMMIT;
