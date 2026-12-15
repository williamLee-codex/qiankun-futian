BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regprocedure('terrace_tap_qa.rank_recovery_state(date,timestamptz)') IS NULL
 OR to_regclass('terrace_tap_qa.event_damage_mapping') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_SOURCED_RULES_QA_ONLY'; END IF;
 IF EXISTS(SELECT FROM terrace_tap_qa.event_damage_mapping)
 THEN RAISE EXCEPTION 'TERRACE_SOURCED_RULES_METADATA_ALREADY_PRESENT'; END IF;
END $guard$;

-- Approved legacy per-layer mix retained by the December 15 integration instruction.
-- A material count is not a slot geometry or a shuffle algorithm.
CREATE TABLE terrace_tap_qa.sourced_layer_counts (
 layer smallint PRIMARY KEY REFERENCES farm_v2_terrace.layer_rules,
 soil smallint NOT NULL CHECK(soil>=0),root smallint NOT NULL CHECK(root>=0),rock smallint NOT NULL CHECK(rock>=0)
);
INSERT INTO terrace_tap_qa.sourced_layer_counts VALUES
 (1,12,4,0),(2,14,4,1),(3,15,6,1),(4,16,8,1),
 (5,19,10,2),(6,20,13,3),(7,21,16,4),(8,23,17,6),
 (9,22,18,9),(10,21,18,11),(11,20,19,14),(12,19,20,17);
DO $counts$
BEGIN
 IF EXISTS(SELECT FROM farm_v2_terrace.layer_rules r LEFT JOIN terrace_tap_qa.sourced_layer_counts s USING(layer)
  WHERE r.hits IS DISTINCT FROM s.soil+2*s.root+3*s.rock)
 OR (SELECT sum(120*soil+250*root+400*rock) FROM terrace_tap_qa.sourced_layer_counts)<>92490
 THEN RAISE EXCEPTION 'TERRACE_SOURCED_COUNTS_DO_NOT_MATCH_LEGACY'; END IF;
END $counts$;
ALTER TABLE terrace_tap_qa.sourced_layer_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_tap_qa.sourced_layer_counts FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

CREATE FUNCTION terrace_tap_qa.import_sourced_layout(p_team uuid,p_week date,p_layout jsonb) RETURNS int
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RAISE EXCEPTION 'TERRACE_SOURCED_RULES_QA_ONLY'; END IF;
 -- The private importer still requires true logical row/column and initial
 -- water edge for each slot from the caller. No viewport dimensions enter.
 PERFORM FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(p_team,p_week) AND sealed FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LAYOUT_NOT_FRESH'; END IF;
 IF EXISTS(SELECT FROM terrace_tap_qa.sourced_layer_counts c LEFT JOIN LATERAL (
  SELECT count(*) FILTER(WHERE material='soil') soil,count(*) FILTER(WHERE material='root') root,
         count(*) FILTER(WHERE material='rock') rock
  FROM farm_v2_terrace.obstacles o WHERE (o.team_id,o.week_key,o.layer)=(p_team,p_week,c.layer)
 ) o ON true WHERE (c.soil,c.root,c.rock) IS DISTINCT FROM (o.soil,o.root,o.rock))
 THEN RAISE EXCEPTION 'TERRACE_LAYER_MATERIAL_COUNTS'; END IF;
 IF jsonb_typeof(p_layout) IS DISTINCT FROM 'array'
 OR EXISTS(SELECT FROM jsonb_to_recordset(p_layout) AS c(row_no int,water_edge boolean)
            WHERE c.water_edge AND c.row_no IS DISTINCT FROM 0)
 THEN RAISE EXCEPTION 'TERRACE_LAYOUT_WATER_EDGE'; END IF;
 -- Existing importer checks each slot exactly once, coordinate uniqueness,
 -- fresh HP, and four-neighbor reachability from the designated water edge.
 RETURN terrace_spirit_qa.import_layout(p_team,p_week,p_layout);
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.import_sourced_layout(uuid,date,jsonb) FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

-- Only these four keys match both the approved effect table and verified
-- asset catalogue as-is. Do not infer descent-06 from art or name alone.
INSERT INTO terrace_tap_qa.event_damage_mapping(ambient,tier,effect) VALUES
 ('ambient-04','initial','chip_1'),       -- initial-04 水脈初通
 ('ambient-01','resonance','chip_2'),     -- resonance-01 地脈共鳴
 ('ambient-01','manifest','clear_1'),     -- manifest-01 天雷破障
 ('ambient-01','descent','clear_3');      -- descent-01 九霄雷動

DO $patch$
DECLARE sql text; mark text;
BEGIN
 SELECT pg_get_functiondef('terrace_tap_qa.natural_cross_on_insert()'::regprocedure) INTO sql;
 mark:=$p$ NEW.receipt:=NEW.receipt||jsonb_build_object('obstacle_effect',details);$p$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_SOURCED_EVENT_ANCHOR'; END IF;
 EXECUTE replace(sql,mark,$p$
 -- Fixed native event key from the tracked ambient and tier, not from a UI.
 details:=details||jsonb_build_object('event_id',NEW.tier||'-'||right(NEW.ambient_id,2));
 $p$||mark);
END $patch$;
COMMIT;
