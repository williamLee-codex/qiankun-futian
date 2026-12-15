-- Disposable candidate only; never part of the normal deployment migration chain.
BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RAISE EXCEPTION 'TERRACE_664_SLOTS_DISPOSABLE_ONLY';
 END IF;
END $guard$;
CREATE TABLE terrace_spirit_qa.layout_664_week (
 team_id uuid NOT NULL,week_key date NOT NULL,PRIMARY KEY(team_id,week_key),
 FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace.week_runs
);
CREATE TABLE terrace_spirit_qa.material_664 (
 layer smallint PRIMARY KEY REFERENCES farm_v2_terrace.layer_rules,
 soil smallint NOT NULL CHECK(soil>=0),root smallint NOT NULL CHECK(root>=0),rock smallint NOT NULL CHECK(rock>=0),
 slots smallint GENERATED ALWAYS AS (soil+root+rock) STORED
);
INSERT INTO terrace_spirit_qa.material_664(layer,soil,root,rock) VALUES (1,12,4,0),(2,14,4,1),(3,15,6,1),(4,16,8,1),(5,22,12,2),(6,24,16,4),(7,28,21,5),(8,32,24,8),(9,34,28,14),(10,37,32,19),(11,38,36,26),(12,41,43,36);
ALTER TABLE terrace_spirit_qa.layout_664_week ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_spirit_qa.material_664 ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION terrace_spirit_qa.max_slot(p_team uuid,p_week date,p_layer int) RETURNS int
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week w WHERE (w.team_id,w.week_key)=(p_team,p_week))
  THEN coalesce((SELECT slots FROM terrace_spirit_qa.material_664 WHERE layer=p_layer),0)::int ELSE 110 END
$$;
CREATE FUNCTION terrace_spirit_qa.register_664(p_team uuid,p_week date) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RAISE EXCEPTION 'TERRACE_664_SLOTS_DISPOSABLE_ONLY';
 END IF;
 PERFORM FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(p_team,p_week)
  AND NOT sealed AND layer=1 AND effective_progress=0 FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM farm_v2_terrace.obstacles WHERE (team_id,week_key)=(p_team,p_week)) THEN
  RAISE EXCEPTION 'TERRACE_664_REQUIRES_EMPTY_NEW_WEEK';
 END IF;
 INSERT INTO terrace_spirit_qa.layout_664_week VALUES(p_team,p_week) ON CONFLICT DO NOTHING;
END $$;
CREATE FUNCTION terrace_spirit_qa.versioned_obstacle_gate() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE src farm_v2_terrace.obstacles%rowtype; is664 boolean;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RAISE EXCEPTION 'TERRACE_664_SLOTS_DISPOSABLE_ONLY';
 END IF;
 -- Across rows and grade families the identity is immutable; only a new seed
 -- can introduce a slot on a versioned board.
 IF TG_OP='UPDATE' AND (OLD.team_id,OLD.week_key,OLD.layer,OLD.slot) IS DISTINCT FROM (NEW.team_id,NEW.week_key,NEW.layer,NEW.slot) THEN
  RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='TERRACE_664_IMMUTABLE_SLOT_ID';
 END IF;
 IF TG_OP='DELETE' THEN src:=OLD; ELSE src:=NEW; END IF;
 SELECT EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(src.team_id,src.week_key)) INTO is664;
 IF is664 THEN
  -- Serialize seeding, updates, and deletion against the sealing lock.
  PERFORM FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(src.team_id,src.week_key) AND NOT sealed FOR UPDATE;
  IF NOT FOUND THEN
   -- The existing spirit progression trigger only mirrors an already-cleared tile.
   -- Never allow the old direct hit function, or edits to the material or identity.
   IF TG_OP='UPDATE' AND pg_trigger_depth()>=2 AND OLD.material=NEW.material
     AND OLD.damage=0 AND NEW.damage=OLD.capacity
     AND EXISTS(SELECT FROM terrace_spirit_qa.tile WHERE (team_id,week_key,layer,slot)=(NEW.team_id,NEW.week_key,NEW.layer,NEW.slot) AND hp=0)
    THEN RETURN NEW;
   END IF;
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='TERRACE_664_SEALED_TERRAIN';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.slot NOT BETWEEN 1 AND terrace_spirit_qa.max_slot(NEW.team_id,NEW.week_key,NEW.layer) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='TERRACE_664_SLOT_LIMIT';
 END IF;
 RETURN NEW;
END $$;
ALTER TABLE farm_v2_terrace.obstacles DROP CONSTRAINT obstacles_slot_check;
ALTER TABLE farm_v2_terrace.obstacles ADD CONSTRAINT obstacles_slot_absolute_check CHECK(slot BETWEEN 1 AND 120);
CREATE TRIGGER isolated_664_obstacle_gate BEFORE INSERT OR UPDATE OR DELETE ON farm_v2_terrace.obstacles
 FOR EACH ROW EXECUTE FUNCTION terrace_spirit_qa.versioned_obstacle_gate();
CREATE FUNCTION terrace_spirit_qa.seal_import_664(p_team uuid,p_week date,p_layout jsonb) RETURNS int
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RAISE EXCEPTION 'TERRACE_664_SLOTS_DISPOSABLE_ONLY';
 END IF;
 PERFORM FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(p_team,p_week)
  AND NOT sealed AND layer=1 AND effective_progress=0 FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(p_team,p_week)) THEN
  RAISE EXCEPTION 'TERRACE_664_WRONG_VERSION_OR_PHASE';
 END IF;
 IF EXISTS(
  SELECT FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL (
   SELECT count(*) FILTER(WHERE material='soil') a,count(*) FILTER(WHERE material='root') b,
    count(*) FILTER(WHERE material='rock') c,count(*) FILTER(WHERE damage<>0) d
   FROM farm_v2_terrace.obstacles o WHERE (o.team_id,o.week_key,o.layer)=(p_team,p_week,m.layer)
  ) x WHERE (m.soil,m.root,m.rock,0) IS DISTINCT FROM (x.a,x.b,x.c,x.d)
 ) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='TERRACE_664_WRONG_MATERIALS'; END IF;
 IF jsonb_typeof(p_layout) IS DISTINCT FROM 'array'
 OR EXISTS(SELECT FROM jsonb_to_recordset(p_layout) AS c(row_no int,col_no int,water_edge boolean)
           WHERE c.row_no NOT BETWEEN 0 AND 119 OR c.col_no NOT BETWEEN 0 AND 119 OR c.water_edge AND c.row_no IS DISTINCT FROM 0)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='TERRACE_664_WRONG_WATER_EDGE'; END IF;
 UPDATE farm_v2_terrace.week_runs SET sealed=true WHERE (team_id,week_key)=(p_team,p_week);
 -- Original importer still checks identical slots, unique coordinates and four-neighbor reachability.
 RETURN terrace_spirit_qa.import_layout(p_team,p_week,p_layout);
END $$;

DO $edit$
DECLARE old text; anchor text;
BEGIN
 SELECT pg_get_functiondef('terrace_spirit_qa.import_layout(uuid,date,jsonb)'::regprocedure) INTO old;
 anchor:='OR EXISTS(SELECT FROM farm_v2_terrace.layer_rules r WHERE r.hits IS DISTINCT FROM';
 IF cardinality(string_to_array(old,anchor))<>2 THEN RAISE EXCEPTION 'TERRACE_664_IMPORT_ANCHOR'; END IF;
 -- Mixed board families preserve old weighted 735 semantics; 664 receives strict material counts
 -- before sealing rather than overwriting old stored progress or the original fruit catalogue.
 EXECUTE replace(old,anchor,'OR NOT EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(p_team,p_week)) AND EXISTS(SELECT FROM farm_v2_terrace.layer_rules r WHERE r.hits IS DISTINCT FROM');
 SELECT pg_get_functiondef('terrace_spirit_qa.apply(uuid,date,uuid,uuid,integer,integer,text,integer,integer,timestamp with time zone)'::regprocedure) INTO old;
 anchor:='p_slot NOT BETWEEN 1 AND 110';
 IF cardinality(string_to_array(old,anchor))<>2 THEN RAISE EXCEPTION 'TERRACE_664_APPLY_ANCHOR'; END IF;
 EXECUTE replace(old,anchor,'p_slot NOT BETWEEN 1 AND terrace_spirit_qa.max_slot(p_team,p_week,p_layer)');
 SELECT pg_get_functiondef('farm_v2_terrace.hit_at(uuid,uuid,uuid,integer,integer,timestamp with time zone)'::regprocedure) INTO old;
 anchor:='IF NOT FOUND THEN RETURN jsonb_build_object(''status'',''not_member''); END IF;';
 IF cardinality(string_to_array(old,anchor))<>2 THEN RAISE EXCEPTION 'TERRACE_664_LEGACY_HIT_ANCHOR'; END IF;
 EXECUTE replace(old,anchor,anchor||$hook$
 IF EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week WHERE (team_id,week_key)=(p_team,week_id)) THEN
  RETURN jsonb_build_object('status','requires_spirit_664');
 END IF;
 $hook$);
END $edit$;
REVOKE ALL ON terrace_spirit_qa.layout_664_week,terrace_spirit_qa.material_664 FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION terrace_spirit_qa.max_slot(uuid,date,int),terrace_spirit_qa.register_664(uuid,date),
 terrace_spirit_qa.versioned_obstacle_gate(),terrace_spirit_qa.seal_import_664(uuid,date,jsonb) FROM PUBLIC,anon,authenticated;
COMMIT;
