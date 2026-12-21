-- Immutable 664 layer fruit amounts per eligible member, approved table.
-- This is data only; recipient eligibility/settlement remain closed.
BEGIN;
CREATE TABLE farm_v2_terrace.layer_fruit_plan_v1(
 layer smallint PRIMARY KEY CHECK(layer BETWEEN 1 AND 12),
 zhu smallint NOT NULL CHECK(zhu>=0),
 bodhi smallint NOT NULL CHECK(bodhi>=0),
 creation smallint NOT NULL CHECK(creation>=0),
 CHECK(zhu+bodhi+creation>0)
);
INSERT INTO farm_v2_terrace.layer_fruit_plan_v1 VALUES
 (1,6,0,0),(2,8,0,0),(3,10,2,0),(4,12,3,0),(5,0,4,0),(6,0,5,0),
 (7,0,5,1),(8,0,5,1),(9,0,0,2),(10,0,0,2),(11,10,4,2),(12,14,2,2);
ALTER TABLE farm_v2_terrace.layer_fruit_plan_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.layer_fruit_plan_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.protect_layer_fruit_plan_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN
 RAISE EXCEPTION 'TERRACE_LAYER_FRUIT_PLAN_IMMUTABLE';
END $guard$;
CREATE TRIGGER layer_fruit_plan_immutable_v1 BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
 ON farm_v2_terrace.layer_fruit_plan_v1 FOR EACH STATEMENT
 EXECUTE FUNCTION farm_v2_terrace.protect_layer_fruit_plan_v1();
REVOKE ALL ON FUNCTION farm_v2_terrace.protect_layer_fruit_plan_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
