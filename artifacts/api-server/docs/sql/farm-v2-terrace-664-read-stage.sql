-- Reviewed staging-only entry. Not in the automatic deployment chain.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'farm_v2_terrace_664_stage'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('farm_v2.terrace_664_stage',true) IS DISTINCT FROM 'verified-local-stage'
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR EXISTS (SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='farm_v2_runtime')
 THEN RAISE EXCEPTION 'TERRACE_664_STAGE_PREREQUISITE'; END IF;
END $guard$;
CREATE SCHEMA farm_v2_terrace_read_stage;
REVOKE ALL ON SCHEMA farm_v2_terrace_read_stage FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE TABLE farm_v2_terrace_read_stage.release_gate(singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace_read_stage.release_gate(singleton) VALUES(true);
CREATE TABLE farm_v2_terrace_read_stage.board(
 team_id uuid NOT NULL, week_key date NOT NULL CHECK(isfinite(week_key) AND extract(isodow FROM week_key)=1),
 team_name text NOT NULL CHECK(length(trim(team_name))>0), layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 13),
 layout_version smallint NOT NULL CHECK(layout_version=664), sealed boolean NOT NULL DEFAULT false,
 PRIMARY KEY(team_id,week_key)
);
CREATE TABLE farm_v2_terrace_read_stage.member(
 team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL REFERENCES public.core_wallets(owner_id),
 active boolean NOT NULL, PRIMARY KEY(team_id,week_key,actor_id),
 FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace_read_stage.board
);
CREATE INDEX terrace_stage_member_actor ON farm_v2_terrace_read_stage.member(actor_id,week_key) WHERE active;
CREATE TABLE farm_v2_terrace_read_stage.tile(
 team_id uuid NOT NULL, week_key date NOT NULL,
 layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),
 slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 120),
 row_no smallint NOT NULL CHECK(row_no>=0), col_no smallint NOT NULL CHECK(col_no>=0),
 water_edge boolean NOT NULL, max_hp smallint NOT NULL CHECK(max_hp IN (120,250,400)),
 hp smallint NOT NULL CHECK(hp>=0 AND hp<=max_hp),
 PRIMARY KEY(team_id,week_key,layer,slot), UNIQUE(team_id,week_key,layer,row_no,col_no),
 FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace_read_stage.board
);
ALTER TABLE farm_v2_terrace_read_stage.release_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_read_stage.board ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_read_stage.member ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_read_stage.tile ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace_read_stage FROM PUBLIC,anon,authenticated,farm_v2_runtime;

-- Only a verified gateway may supply actor; no client team ID, timestamp or week.
CREATE FUNCTION farm_v2_terrace_read_stage.read_hud(p_actor text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid; local_at timestamp:=statement_timestamp() AT TIME ZONE 'Asia/Taipei';
 v_week date:=date_trunc('week',local_at)::date; result jsonb;
BEGIN
 IF current_database()<>'farm_v2_terrace_664_stage' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT EXISTS(SELECT 1 FROM farm_v2_terrace_read_stage.release_gate WHERE singleton AND enabled)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 actor:=public.farm_v2_resolve_verified_wallet_owner(p_actor);
 IF actor IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 IF local_at<v_week+time '08:00' THEN
  IF local_at>=v_week+time '05:00' THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
  v_week:=v_week-7;
 END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('team_id',b.team_id,'name',b.team_name,
  'layer',b.layer,'layout_version',b.layout_version,'obstacles',g.rows) ORDER BY b.team_id),'[]'::jsonb) INTO result
 FROM farm_v2_terrace_read_stage.member m
 JOIN farm_v2_terrace_read_stage.board b ON (b.team_id,b.week_key)=(m.team_id,m.week_key)
 CROSS JOIN LATERAL(
   SELECT count(*) FILTER(WHERE t.max_hp=120) AS soil,count(*) FILTER(WHERE t.max_hp=250) AS roots,count(*) FILTER(WHERE t.max_hp=400) AS rocks,max(t.slot) AS last_slot, coalesce(jsonb_agg(jsonb_build_object('slot',t.slot,'row',t.row_no,'column',t.col_no,
       'water_edge',t.water_edge,'hp',t.hp,'max_hp',t.max_hp) ORDER BY t.slot),'[]'::jsonb) AS rows
   FROM farm_v2_terrace_read_stage.tile t WHERE (t.team_id,t.week_key,t.layer)=(b.team_id,b.week_key,b.layer)
 ) g
 WHERE m.actor_id=actor AND m.active AND m.week_key=v_week AND b.sealed
 AND g.soil=(ARRAY[12,14,15,16,22,24,28,32,34,37,38,41,0])[b.layer]
 AND g.roots=(ARRAY[4,4,6,8,12,16,21,24,28,32,36,43,0])[b.layer]
 AND g.rocks=(ARRAY[0,1,1,1,2,4,5,8,14,19,26,36,0])[b.layer]
 AND coalesce(g.last_slot,0)=jsonb_array_length(g.rows);
 IF jsonb_array_length(result)>3 THEN RETURN jsonb_build_object('status','roster_unavailable'); END IF;
 RETURN jsonb_build_object('status','ready','teams',result);
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace_read_stage.read_hud(text) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT USAGE ON SCHEMA farm_v2_terrace_read_stage TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace_read_stage.read_hud(text) TO farm_v2_runtime;
COMMIT;
