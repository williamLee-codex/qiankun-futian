-- Farm V2 terrace progression candidate. Synthetic PostgreSQL only; not a production migration.
-- No account, wallet, inventory, friendship, rewards or other schema writes.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
    OR current_database() <> 'postgres'
    OR pg_catalog.inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
    OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema')
      AND nspname NOT LIKE 'pg\_%' ESCAPE '\') THEN
   RAISE EXCEPTION 'TERRACE_SYNTHETIC_DATABASE_REQUIRED';
 END IF;
END $guard$;
CREATE SCHEMA farm_v2_terrace;
REVOKE ALL ON SCHEMA farm_v2_terrace FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA farm_v2_terrace REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
CREATE TABLE farm_v2_terrace.layer_rules(
  layer smallint PRIMARY KEY CHECK (layer BETWEEN 1 AND 12),
  hits smallint NOT NULL CHECK (hits>0), zhu smallint NOT NULL CHECK (zhu>=0),
  bodhi smallint NOT NULL CHECK (bodhi>=0), creation smallint NOT NULL CHECK (creation>=0)
);
INSERT INTO farm_v2_terrace.layer_rules VALUES
 (1,20,6,0,0),(2,25,8,0,0),(3,30,10,2,0),(4,35,12,3,0),
 (5,45,0,4,0),(6,55,0,5,0),(7,65,0,5,1),(8,75,0,5,1),
 (9,85,0,0,2),(10,90,0,0,2),(11,100,10,4,2),(12,110,14,2,2);

CREATE FUNCTION farm_v2_terrace.valid_scenes(s smallint[])
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT array_ndims(s)=1 AND array_lower(s,1)=1 AND cardinality(s)=12 AND s[1]=1
    AND (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(s) AS v(x)) =
        ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[];
$$;
CREATE TABLE farm_v2_terrace.week_runs (
  team_id uuid NOT NULL, week_key date NOT NULL CHECK (extract(isodow FROM week_key)=1),
  scenes smallint[] NOT NULL CHECK (farm_v2_terrace.valid_scenes(scenes)),
  sealed boolean NOT NULL DEFAULT false,
  layer smallint NOT NULL DEFAULT 1 CHECK (layer BETWEEN 1 AND 13),
  effective_progress smallint NOT NULL DEFAULT 0 CHECK (effective_progress BETWEEN 0 AND 735),
  PRIMARY KEY(team_id,week_key),
  CHECK ((layer=13)=(effective_progress=735))
);
CREATE TABLE farm_v2_terrace.members (
  team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL, active boolean NOT NULL DEFAULT true,
  joined_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY(team_id,week_key,actor_id), FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace.week_runs
);

CREATE INDEX terrace_actor_week ON farm_v2_terrace.members(actor_id,week_key);
CREATE TABLE farm_v2_terrace.obstacles (
  team_id uuid NOT NULL, week_key date NOT NULL, layer smallint NOT NULL REFERENCES farm_v2_terrace.layer_rules,
  slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 110),
  material text NOT NULL CHECK (material IN ('soil','root','rock')),
  capacity smallint GENERATED ALWAYS AS (CASE material WHEN 'soil' THEN 1 WHEN 'root' THEN 2 WHEN 'rock' THEN 3 END) STORED,
  damage smallint NOT NULL DEFAULT 0 CHECK (damage>=0 AND damage<=capacity),
  PRIMARY KEY(team_id,week_key,layer,slot), FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace.week_runs
);
CREATE TABLE farm_v2_terrace.layer_clears (
  team_id uuid NOT NULL, week_key date NOT NULL, layer smallint NOT NULL REFERENCES farm_v2_terrace.layer_rules,
  cleared_at timestamptz NOT NULL,
  PRIMARY KEY(team_id,week_key,layer), FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace.week_runs
);
-- Base reward journal only. No rounding, bonus, player-inventory credit or redemption.
CREATE TABLE farm_v2_terrace.base_fruit_grants (
 team_id uuid NOT NULL, week_key date NOT NULL, layer smallint NOT NULL, actor_id uuid NOT NULL,
 zhu smallint NOT NULL CHECK (zhu>=0), bodhi smallint NOT NULL CHECK (bodhi>=0), creation smallint NOT NULL CHECK(creation>=0),
 PRIMARY KEY(team_id,week_key,layer,actor_id),
 FOREIGN KEY(team_id,week_key,layer) REFERENCES farm_v2_terrace.layer_clears,
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
CREATE INDEX terrace_fruit_actor ON farm_v2_terrace.base_fruit_grants(actor_id);
CREATE TABLE farm_v2_terrace.hit_log (
  team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL, request_id uuid NOT NULL,
  day_key date NOT NULL, layer smallint NOT NULL CHECK (layer BETWEEN 1 AND 13),
  slot smallint NOT NULL, occurred_at timestamptz NOT NULL,
  marks smallint NOT NULL CHECK (marks BETWEEN 1 AND 5), receipt jsonb NOT NULL,
  PRIMARY KEY(team_id,actor_id,request_id), FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
CREATE INDEX terrace_daily_hits ON farm_v2_terrace.hit_log(team_id,week_key,actor_id,day_key);
ALTER TABLE farm_v2_terrace.layer_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.week_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.obstacles ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.layer_clears ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.base_fruit_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.hit_log ENABLE ROW LEVEL SECURITY;

-- Capacity primitive for an already-authorized invitation or random join. A future
-- caller must first resolve reciprocity, payment and the active week server-side.
CREATE FUNCTION farm_v2_terrace.add_member(p_team uuid,p_week date,p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_team IS NULL OR p_week IS NULL OR p_actor IS NULL THEN RETURN 'invalid_input'; END IF;
 -- Stable actor/week lock serializes different-team joins. Team row lock then
 -- serializes occupancy with other joins for this team.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/join/'||p_actor::text||'/'||
   (p_week-date '2000-01-01')::text,0));
 PERFORM 1 FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week FOR UPDATE;
 IF NOT FOUND THEN RETURN 'unknown_team_week'; END IF;
 IF EXISTS (SELECT 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor)
   THEN RETURN 'already_joined'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.members WHERE week_key=p_week AND actor_id=p_actor)>=3
   THEN RETURN 'weekly_team_limit'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week AND active)>=50
   THEN RETURN 'team_full'; END IF;
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id) VALUES (p_team,p_week,p_actor);
 RETURN 'ok';
END $$;

-- No default obstacle layout. The caller must supply and lock an approved layout.
CREATE FUNCTION farm_v2_terrace.seal_layout(p_team uuid,p_week date)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_sealed boolean;
BEGIN
 SELECT sealed INTO STRICT v_sealed FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week FOR UPDATE;
 IF v_sealed THEN RETURN; END IF;
 IF EXISTS (
   SELECT 1 FROM farm_v2_terrace.layer_rules r
   LEFT JOIN farm_v2_terrace.obstacles o ON o.layer=r.layer AND o.team_id=p_team AND o.week_key=p_week
   GROUP BY r.layer,r.hits HAVING coalesce(sum(o.capacity),0)<>r.hits OR coalesce(sum(o.damage),0)<>0
     OR count(o.slot)<>max(o.slot) OR min(o.slot)<>1
 ) THEN RAISE EXCEPTION 'TERRACE_LAYOUT_NOT_APPROVED_OR_INVALID'; END IF;
 UPDATE farm_v2_terrace.week_runs SET sealed=true WHERE team_id=p_team AND week_key=p_week;
END $$;

CREATE FUNCTION farm_v2_terrace.clock_at(p_at timestamptz)
RETURNS TABLE(day_key date, week_key date, opens boolean, settles_at timestamptz)
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 WITH local_clock AS (SELECT p_at AT TIME ZONE 'Asia/Taipei' AS wall),
 keys AS (SELECT wall,(wall-interval '5 hours')::date AS d FROM local_clock),
 resolved AS (SELECT wall,d,date_trunc('week',d::timestamp)::date AS w FROM keys)
 SELECT d,w,NOT(extract(isodow FROM wall)=1 AND wall::time>=time '05:00' AND wall::time<time '08:00'),
   ((w+7)+time '05:00') AT TIME ZONE 'Asia/Taipei'
 FROM resolved;
$$;

-- Read one persisted scene/order for all clients; do not derive the scene from device time or aspect ratio.
CREATE FUNCTION farm_v2_terrace.snapshot_at(p_team uuid,p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
 clock_row record; run farm_v2_terrace.week_runs%ROWTYPE; tiles jsonb; consumed integer;
BEGIN
 IF p_team IS NULL OR p_actor IS NULL OR p_at IS NULL THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO clock_row FROM farm_v2_terrace.clock_at(p_at);
 IF NOT clock_row.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT * INTO run FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=clock_row.week_key;
 IF NOT FOUND OR NOT run.sealed THEN RETURN jsonb_build_object('status','no_active_layout'); END IF;
 IF NOT EXISTS (SELECT 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=clock_row.week_key AND actor_id=p_actor AND active AND joined_at<=p_at)
   THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot',slot,'material',material,'damage',damage) ORDER BY slot),'[]'::jsonb)
 INTO tiles FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=clock_row.week_key AND layer=run.layer;
 SELECT count(*) INTO consumed FROM farm_v2_terrace.hit_log WHERE team_id=p_team AND week_key=clock_row.week_key
   AND actor_id=p_actor AND day_key=clock_row.day_key;
 RETURN jsonb_build_object('status','ok','week_key',clock_row.week_key,'layer',run.layer,
   'scene',CASE WHEN run.layer=13 THEN NULL ELSE lpad(run.scenes[run.layer]::text,2,'0') END,
   'spring',run.layer=1,'buzhou',run.layer=13,'remaining',3-consumed,
   'settles_at',clock_row.settles_at,'obstacles',tiles);
END $$;

-- Both manual and automated callers must use this same locked ledger in a future authenticated integration.
-- The explicit clock is a PRIVATE regression-test seam, never from player input.
CREATE FUNCTION farm_v2_terrace.hit_at(p_team uuid,p_actor uuid,p_key uuid,p_layer integer,p_slot integer,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 clock_row record; day_id date; week_id date; run farm_v2_terrace.week_runs%ROWTYPE;
 old_hit farm_v2_terrace.hit_log%ROWTYPE; tile farm_v2_terrace.obstacles%ROWTYPE;
 consumed int; grant_marks integer; dealt smallint:=0; complete boolean:=false;
 response jsonb;
BEGIN
 IF p_team IS NULL OR p_actor IS NULL OR p_key IS NULL OR p_layer IS NULL OR p_slot IS NULL OR p_at IS NULL
   THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO clock_row FROM farm_v2_terrace.clock_at(p_at);
 IF NOT clock_row.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 day_id:=clock_row.day_key;
 week_id:=clock_row.week_key;
 SELECT * INTO run FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=week_id FOR UPDATE;
 IF NOT FOUND OR NOT run.sealed THEN RETURN jsonb_build_object('status','no_active_layout'); END IF;
 PERFORM 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=week_id AND actor_id=p_actor AND active AND joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT * INTO old_hit FROM farm_v2_terrace.hit_log WHERE team_id=p_team AND actor_id=p_actor AND request_id=p_key;
 IF FOUND THEN
    IF old_hit.layer=p_layer AND old_hit.slot=p_slot THEN RETURN old_hit.receipt; END IF;
    RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF p_layer<>run.layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF p_layer=13 AND p_slot<>1 THEN RETURN jsonb_build_object('status','unknown_slot'); END IF;
 IF p_layer < 13 THEN
   SELECT * INTO tile FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=week_id AND layer=p_layer AND slot=p_slot;
   IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_slot'); END IF;
   IF tile.damage=tile.capacity THEN RETURN jsonb_build_object('status','already_clear'); END IF;
 END IF;
 SELECT count(*) INTO consumed FROM farm_v2_terrace.hit_log WHERE team_id=p_team AND week_key=week_id AND actor_id=p_actor AND day_key=day_id;
 IF consumed>=3 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
 IF p_layer < 13 THEN
   dealt:=1;
   UPDATE farm_v2_terrace.obstacles SET damage=damage+dealt WHERE team_id=p_team AND week_key=week_id AND layer=p_layer AND slot=p_slot;
   complete:=NOT EXISTS (SELECT 1 FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=week_id AND layer=p_layer AND damage<capacity);
   IF complete THEN
      INSERT INTO farm_v2_terrace.layer_clears(team_id,week_key,layer,cleared_at) VALUES (p_team,week_id,p_layer,p_at);
      INSERT INTO farm_v2_terrace.base_fruit_grants(team_id,week_key,layer,actor_id,zhu,bodhi,creation)
      SELECT p_team,week_id,p_layer,m.actor_id,r.zhu,r.bodhi,r.creation
      FROM farm_v2_terrace.members m CROSS JOIN farm_v2_terrace.layer_rules r
      WHERE m.team_id=p_team AND m.week_key=week_id AND m.active AND m.joined_at<=p_at AND r.layer=p_layer;
   END IF;
   UPDATE farm_v2_terrace.week_runs SET effective_progress=effective_progress+dealt,layer=layer+complete::int
   WHERE team_id=p_team AND week_key=week_id;
 END IF;
 grant_marks:=1+floor(random()*5)::int;
 response:=jsonb_build_object('status','ok','week_key',week_id,'layer',p_layer,'buzhou',p_layer=13,
   'scene',CASE WHEN p_layer=13 THEN NULL ELSE run.scenes[p_layer] END,'slot',p_slot,'marks',grant_marks,
   'damage',dealt,'remaining',2-consumed,'layer_cleared',complete,'next_layer',p_layer+complete::int);
 INSERT INTO farm_v2_terrace.hit_log(team_id,week_key,actor_id,request_id,day_key,layer,slot,occurred_at,marks,receipt)
 VALUES (p_team,week_id,p_actor,p_key,day_id,p_layer,p_slot,p_at,grant_marks,response);
 RETURN response;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_terrace FROM PUBLIC, anon, authenticated;
COMMIT;
