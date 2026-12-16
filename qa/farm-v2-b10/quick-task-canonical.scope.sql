BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $scope$
BEGIN
 IF current_database()<>'neondb' OR current_user<>'neondb_owner'
   OR current_setting('neon.project_id',true) IS DISTINCT FROM 'cool-heart-51218275'
   OR current_setting('neon.branch_id',true) IS DISTINCT FROM 'br-billowing-star-bi0jjh9p'
 THEN RAISE EXCEPTION 'TEST_DATABASE_ONLY'; END IF;
END $scope$;
