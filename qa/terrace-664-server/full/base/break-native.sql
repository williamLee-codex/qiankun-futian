
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR current_database()<>'postgres'
 OR to_regclass('farm_v2_terrace.obstacles') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_SPIRIT_QA_ONLY'; END IF;
END $guard$;
CREATE SCHEMA terrace_spirit_qa;
REVOKE ALL ON SCHEMA terrace_spirit_qa FROM PUBLIC,anon,authenticated;
CREATE TABLE terrace_spirit_qa.tile (
 team_id uuid NOT NULL, week_key date NOT NULL, layer smallint NOT NULL, slot smallint NOT NULL,
 row_no smallint NOT NULL CHECK(row_no>=0), col_no smallint NOT NULL CHECK(col_no>=0),
 water_edge boolean NOT NULL, max_hp smallint NOT NULL CHECK(max_hp IN(120,250,400)),
 hp smallint NOT NULL CHECK(hp>=0 AND hp<=max_hp),
 PRIMARY KEY(team_id,week_key,layer,slot), UNIQUE(team_id,week_key,layer,row_no,col_no),
 FOREIGN KEY(team_id,week_key,layer,slot) REFERENCES farm_v2_terrace.obstacles
);
CREATE TABLE terrace_spirit_qa.hit (
 team_id uuid NOT NULL,week_key date NOT NULL,actor_id uuid NOT NULL,request_id uuid NOT NULL,
 day_key date NOT NULL,layer smallint NOT NULL,slot smallint NOT NULL,source text NOT NULL CHECK(source IN ('mark','assist','event','spell')),
 base int NOT NULL,extra int NOT NULL,receipt jsonb NOT NULL,
 PRIMARY KEY(team_id,actor_id,request_id), FOREIGN KEY(team_id,week_key,layer,slot) REFERENCES terrace_spirit_qa.tile,
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
CREATE INDEX spirit_actor_day ON terrace_spirit_qa.hit(actor_id,week_key,team_id,day_key);
ALTER TABLE terrace_spirit_qa.tile ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_spirit_qa.hit ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION terrace_spirit_qa.isolated() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(current_setting('farm_v2.terrace_isolated',true)='synthetic-proof-only' AND inet_server_addr()='127.0.0.1'::inet AND current_database()='postgres',false)
$$;
-- Canonical coordinates only; they are not inferred from artwork or slot numbering.
-- Read the untouched material/slot ids and legacy budget; refuse partial or unreachable layouts.
CREATE FUNCTION terrace_spirit_qa.import_layout(p_team uuid,p_week date,p_layout jsonb)
RETURNS int LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n int;
BEGIN
 IF NOT terrace_spirit_qa.isolated() THEN RAISE EXCEPTION 'TERRACE_SPIRIT_QA_ONLY'; END IF;
 PERFORM FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed AND layer=1 AND effective_progress=0 FOR UPDATE;
 IF NOT FOUND OR jsonb_typeof(p_layout) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'LAYOUT_NOT_FRESH'; END IF;
 INSERT INTO terrace_spirit_qa.tile
 SELECT p_team,p_week,o.layer,o.slot,c.row_no,c.col_no,c.water_edge,
  CASE o.material WHEN 'soil' THEN 120 WHEN 'root' THEN 250 WHEN 'rock' THEN 400 END,
  CASE o.material WHEN 'soil' THEN 120 WHEN 'root' THEN 250 WHEN 'rock' THEN 400 END
 FROM jsonb_to_recordset(p_layout) AS c(layer smallint,slot smallint,row_no smallint,col_no smallint,water_edge boolean)
 JOIN farm_v2_terrace.obstacles o ON (o.team_id,o.week_key,o.layer,o.slot)=(p_team,p_week,c.layer,c.slot)
 WHERE o.damage=0;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>jsonb_array_length(p_layout) OR n<>(SELECT count(*) FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.layer_rules r WHERE r.hits IS DISTINCT FROM
   (SELECT sum(o.capacity)::smallint FROM farm_v2_terrace.obstacles o WHERE (o.team_id,o.week_key,o.layer)=(p_team,p_week,r.layer)))
 THEN RAISE EXCEPTION 'LAYOUT_MISMATCH'; END IF;
 IF n<>(WITH RECURSIVE adjacent(layer,row_no,col_no) AS (
  SELECT t.layer,t.row_no,t.col_no FROM terrace_spirit_qa.tile t WHERE t.team_id=p_team AND t.week_key=p_week AND t.water_edge
  UNION
  SELECT t.layer,t.row_no,t.col_no FROM terrace_spirit_qa.tile t JOIN adjacent x ON t.layer=x.layer AND abs(t.row_no-x.row_no)+abs(t.col_no-x.col_no)=1
   WHERE t.team_id=p_team AND t.week_key=p_week
 ) SELECT count(*) FROM adjacent) THEN RAISE EXCEPTION 'LAYOUT_UNREACHABLE'; END IF;
 RETURN n;
END $$;
CREATE FUNCTION terrace_spirit_qa.frontier(p_team uuid,p_week date,p_layer int)
RETURNS TABLE(slot smallint,hp smallint) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT x.slot,x.hp FROM terrace_spirit_qa.tile x WHERE terrace_spirit_qa.isolated() AND (x.team_id,x.week_key,x.layer)=(p_team,p_week,p_layer)
 AND x.hp>0 AND (x.water_edge OR EXISTS(
   SELECT FROM terrace_spirit_qa.tile y WHERE (x.team_id,x.week_key,x.layer)=(y.team_id,y.week_key,y.layer)
    AND y.hp=0 AND abs(x.row_no-y.row_no)+abs(x.col_no-y.col_no)=1))
 ORDER BY x.hp DESC,x.slot
$$;
-- Internal damage adapter only. The eventual game API must derive p_source and
-- base/extra from the authenticated hit, seat ledger and server RNG, and call
-- this in the same transaction as quotas, marks, fruit journal and treasure.
-- For automatic picks p_slot = NULL, selecting again under the same lock.
CREATE FUNCTION terrace_spirit_qa.apply(
 p_team uuid,p_week date,p_actor uuid,p_request uuid,p_layer int,p_slot int,
 p_source text,p_base int,p_extra int,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c record; old terrace_spirit_qa.hit%rowtype; old_hp int; target int; dealt int; base_points int:=0; points int:=0; r jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() THEN RAISE EXCEPTION 'TERRACE_SPIRIT_QA_ONLY'; END IF;
 IF p_team IS NULL OR p_week IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_slot IS NOT NULL AND p_slot NOT BETWEEN 1 AND 110
 OR p_source IS NULL OR p_source NOT IN('mark','assist','event','spell')
 OR p_base IS NULL OR p_base NOT BETWEEN 1 AND 400 OR p_extra IS NULL OR p_extra NOT BETWEEN 0 AND 314
 OR p_source IN('mark','assist') AND p_base NOT BETWEEN 30 AND 157
 OR p_source IN('event','spell') AND (p_extra<>0 OR p_slot IS NULL)
 THEN RETURN jsonb_build_object('status','bad_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.opens IS DISTINCT FROM true OR c.week_key<>p_week THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 PERFORM FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_layout'); END IF;
 -- Protect the actor's personal limit across different teams, not seat numbers.
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace_break_qa/'||p_actor::text||'/'||p_week,0));
 SELECT * INTO old FROM terrace_spirit_qa.hit WHERE team_id=p_team AND actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF (old.week_key,old.layer,old.source,old.base,old.extra)=(p_week,p_layer,p_source,p_base,p_extra)
   AND (old.receipt->>'mode')=(CASE WHEN p_slot IS NULL THEN 'auto' ELSE 'explicit' END)
   AND (p_slot IS NULL OR p_slot=old.slot) THEN RETURN old.receipt; END IF;
  RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.members m WHERE (m.team_id,m.week_key,m.actor_id)=(p_team,p_week,p_actor) AND m.active AND m.joined_at<=p_at)
 THEN RETURN jsonb_build_object('status','not_member'); END IF;
 IF EXISTS(SELECT FROM terrace_spirit_qa.tile x WHERE (x.team_id,x.week_key)=(p_team,p_week) AND x.layer<p_layer AND x.hp>0)
 THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF p_slot IS NULL THEN
  SELECT f.slot INTO target FROM terrace_spirit_qa.frontier(p_team,p_week,p_layer) f ORDER BY f.hp DESC,f.slot LIMIT 1;
 ELSE target:=p_slot; END IF;
 SELECT hp INTO old_hp FROM terrace_spirit_qa.tile WHERE (team_id,week_key,layer,slot)=(p_team,p_week,p_layer,target);
 IF old_hp IS NULL OR old_hp=0 THEN RETURN jsonb_build_object('status','not_live_tile'); END IF;
 IF p_source IN('mark','assist') AND NOT EXISTS(SELECT FROM terrace_spirit_qa.frontier(p_team,p_week,p_layer) f WHERE f.slot=target)
 THEN RETURN jsonb_build_object('status','not_adjacent'); END IF;
 dealt:=least(old_hp,p_base+p_extra);
 IF p_source IN('mark','assist') THEN base_points:=least(old_hp,p_base); END IF;
 IF p_source='mark'
 AND (SELECT count(*) FROM terrace_spirit_qa.hit z WHERE z.actor_id=p_actor AND z.team_id=p_team AND z.week_key=p_week AND z.day_key=c.day_key AND (z.receipt->>'personal_points')::int>0)<3
 AND (SELECT count(*) FROM terrace_spirit_qa.hit z WHERE z.actor_id=p_actor AND z.week_key=p_week AND (z.receipt->>'personal_points')::int>0)<63
 THEN points:=base_points; END IF;
 UPDATE terrace_spirit_qa.tile SET hp=hp-dealt WHERE (team_id,week_key,layer,slot)=(p_team,p_week,p_layer,target);
 r:=jsonb_build_object('status','ok','slot',target,'hp',old_hp-dealt,'dealt',dealt,'team_points',dealt,'personal_points',points,
  'mode',CASE WHEN p_slot IS NULL THEN 'auto' ELSE 'explicit' END);
 INSERT INTO terrace_spirit_qa.hit VALUES(p_team,p_week,p_actor,p_request,c.day_key,p_layer,target,p_source,p_base,p_extra,r);
 RETURN r;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA terrace_spirit_qa FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_spirit_qa FROM PUBLIC,anon,authenticated;
COMMIT;
