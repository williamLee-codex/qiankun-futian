CREATE FUNCTION pg_temp.good(x boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF x IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL %',msg; END IF; RAISE NOTICE 'PASS %',msg;END $$;
INSERT INTO farm_v2_terrace.tian_gong_fruit_carry VALUES ('31000000-0000-4000-8000-000000000006','zhuguo',8);
