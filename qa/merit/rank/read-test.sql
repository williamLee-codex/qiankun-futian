UPDATE farm_v2_rank.participants SET is_test=true WHERE member_id='00000000-0000-0000-0000-000000000001';
DO $check$ DECLARE r jsonb; BEGIN
 r:=public.farm_v2_rank_read_board('00000000-0000-0000-0000-000000000001','week','merit',NULL);
 IF r#>>'{personal,score}' IS DISTINCT FROM '1600' THEN RAISE EXCEPTION 'RED: private test account earned score unavailable'; END IF;
 IF r#>>'{personal,place}' IS NOT NULL OR r#>>'{personal,toFirst}' IS NOT NULL OR r#>>'{personal,toMinimum}' IS NOT NULL THEN RAISE EXCEPTION 'test reward eligibility was expanded'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(r->'slots') s WHERE (s->>'mine')::boolean) THEN RAISE EXCEPTION 'test player placed in real board'; END IF;
END $check$;
SELECT 'PASS: own earned points visible, test account placement/award eligibility unchanged' AS result;
