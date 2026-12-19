-- Developer-owned reviewer-only 664 read projection. Never in an automatic migration chain.
-- Requires caller-owned explicit transaction and SET LOCAL farm_v2.terrace_preview_expected_sha.
-- Does not change the attestation row, grant runtime writes, populate terrain, or enable the gate.
SAVEPOINT terrace_664_read_preview_install;
DO $guard$
DECLARE expected text:=current_setting('farm_v2.terrace_preview_expected_sha',true);
BEGIN
 IF current_database()<>'neondb' THEN RAISE EXCEPTION 'TERRACE_664_PREVIEW_DATABASE'; END IF;
 IF expected IS NULL OR expected !~ '^[0-9a-f]{40}$' OR expected='37973daf6ea43e505b72725ee5b2613dad0ce805'
 THEN RAISE EXCEPTION 'TERRACE_664_PREVIEW_EXPECTED_BUILD'; END IF;
 IF to_regclass('farm_v2_terrace_preview_guard.target') IS NULL OR to_regclass('public.core_wallets') IS NULL
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_664_PREVIEW_PREREQUISITE'; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='farm_terrace_664_preview'
  AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 THEN RAISE EXCEPTION 'TERRACE_664_PREVIEW_ROLE'; END IF;
 IF current_user IN ('farm_terrace_664_preview','anon','authenticated')
 OR pg_has_role('farm_terrace_664_preview',current_user,'MEMBER')
 OR NOT has_function_privilege(current_user,'public.farm_v2_resolve_verified_wallet_owner(text)','EXECUTE')
 OR NOT has_table_privilege(current_user,'farm_v2_terrace_preview_guard.target','SELECT')
 THEN RAISE EXCEPTION 'TERRACE_664_PREVIEW_OWNER'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace_preview_guard.target)<>1 OR NOT EXISTS(
  SELECT FROM farm_v2_terrace_preview_guard.target t
  WHERE t.singleton IS TRUE
   AND t.project_id='cool-heart-51218275' AND t.branch_id='br-billowing-star-bi0jjh9p'
   AND t.build_sha=expected AND t.writes_enabled IS FALSE
   AND t.grid_count=ARRAY[16,19,22,25,36,44,54,64,76,88,100,120]::smallint[])
 THEN RAISE EXCEPTION 'TERRACE_664_PREVIEW_ATTESTATION'; END IF;
END $guard$;
CREATE SCHEMA farm_v2_terrace_read_preview;
REVOKE ALL ON SCHEMA farm_v2_terrace_read_preview FROM PUBLIC,anon,authenticated,farm_terrace_664_preview;
CREATE TABLE farm_v2_terrace_read_preview.release_gate(singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false, expected_build_sha text NOT NULL CHECK(expected_build_sha ~ '^[0-9a-f]{40}$'));
INSERT INTO farm_v2_terrace_read_preview.release_gate(singleton,expected_build_sha) VALUES(true,current_setting('farm_v2.terrace_preview_expected_sha'));
CREATE TABLE farm_v2_terrace_read_preview.board(
 team_id uuid NOT NULL, week_key date NOT NULL CHECK(isfinite(week_key) AND extract(isodow FROM week_key)=1),
 team_name text NOT NULL CHECK(length(trim(team_name))>0), layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 13),
 layout_version smallint NOT NULL CHECK(layout_version=664), sealed boolean NOT NULL DEFAULT false,
 PRIMARY KEY(team_id,week_key)
);
CREATE TABLE farm_v2_terrace_read_preview.member(
 team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL REFERENCES public.core_wallets(owner_id),
 active boolean NOT NULL, PRIMARY KEY(team_id,week_key,actor_id),
 FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace_read_preview.board
);
CREATE INDEX terrace_stage_member_actor ON farm_v2_terrace_read_preview.member(actor_id,week_key) WHERE active;
CREATE TABLE farm_v2_terrace_read_preview.tile(
 team_id uuid NOT NULL, week_key date NOT NULL,
 layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),
 slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 120),
 row_no smallint NOT NULL CHECK(row_no>=0), col_no smallint NOT NULL CHECK(col_no>=0),
 water_edge boolean NOT NULL, max_hp smallint NOT NULL CHECK(max_hp IN (120,250,400)),
 hp smallint NOT NULL CHECK(hp>=0 AND hp<=max_hp),
 PRIMARY KEY(team_id,week_key,layer,slot), UNIQUE(team_id,week_key,layer,row_no,col_no),
 FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace_read_preview.board
);
ALTER TABLE farm_v2_terrace_read_preview.release_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_read_preview.board ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_read_preview.member ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_read_preview.tile ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace_read_preview FROM PUBLIC,anon,authenticated,farm_terrace_664_preview;

-- Only a verified gateway may supply actor; no client team ID, timestamp or week.
CREATE FUNCTION farm_v2_terrace_read_preview.read_hud(p_actor text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid; local_at timestamp:=statement_timestamp() AT TIME ZONE 'Asia/Taipei';
 v_week date:=date_trunc('week',local_at)::date; result jsonb;
BEGIN
 IF current_database()<>'neondb' OR NOT EXISTS(
   SELECT FROM farm_v2_terrace_read_preview.release_gate g
   CROSS JOIN farm_v2_terrace_preview_guard.target t
   WHERE g.singleton AND g.enabled
    AND t.singleton IS TRUE AND t.project_id='cool-heart-51218275' AND t.branch_id='br-billowing-star-bi0jjh9p'
    AND t.build_sha=g.expected_build_sha AND t.build_sha<>'37973daf6ea43e505b72725ee5b2613dad0ce805'
    AND t.grid_count=ARRAY[16,19,22,25,36,44,54,64,76,88,100,120]::smallint[] AND t.writes_enabled IS FALSE
    AND (SELECT count(*) FROM farm_v2_terrace_preview_guard.target)=1)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 actor:=public.farm_v2_resolve_verified_wallet_owner(p_actor);
 IF actor IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 IF local_at<v_week+time '08:00' THEN
  IF local_at>=v_week+time '05:00' THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
  v_week:=v_week-7;
 END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('team_id',b.team_id,'name',b.team_name,
  'layer',b.layer,'layout_version',b.layout_version,'obstacles',g.rows) ORDER BY b.team_id),'[]'::jsonb) INTO result
 FROM farm_v2_terrace_read_preview.member m
 JOIN farm_v2_terrace_read_preview.board b ON (b.team_id,b.week_key)=(m.team_id,m.week_key)
 CROSS JOIN LATERAL(
   SELECT count(*) FILTER(WHERE t.max_hp=120) AS soil,count(*) FILTER(WHERE t.max_hp=250) AS roots,count(*) FILTER(WHERE t.max_hp=400) AS rocks,max(t.slot) AS last_slot, coalesce(jsonb_agg(jsonb_build_object('slot',t.slot,'row',t.row_no,'column',t.col_no,
       'water_edge',t.water_edge,'hp',t.hp,'max_hp',t.max_hp,
       'canHit',t.hp>0 AND (t.water_edge OR EXISTS(
         SELECT FROM farm_v2_terrace_read_preview.tile y
         WHERE (y.team_id,y.week_key,y.layer)=(t.team_id,t.week_key,t.layer)
          AND y.hp=0 AND abs(y.row_no-t.row_no)+abs(y.col_no-t.col_no)=1))) ORDER BY t.slot),'[]'::jsonb) AS rows
   FROM farm_v2_terrace_read_preview.tile t WHERE (t.team_id,t.week_key,t.layer)=(b.team_id,b.week_key,b.layer)
 ) g
 WHERE m.actor_id=actor AND m.active AND m.week_key=v_week AND b.sealed
 AND g.soil=(ARRAY[12,14,15,16,22,24,28,32,34,37,38,41,0])[b.layer]
 AND g.roots=(ARRAY[4,4,6,8,12,16,21,24,28,32,36,43,0])[b.layer]
 AND g.rocks=(ARRAY[0,1,1,1,2,4,5,8,14,19,26,36,0])[b.layer]
 AND coalesce(g.last_slot,0)=jsonb_array_length(g.rows);
 IF jsonb_array_length(result)>3 THEN RETURN jsonb_build_object('status','roster_unavailable'); END IF;
 RETURN jsonb_build_object('status','ready','teams',result);
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace_read_preview.read_hud(text) FROM PUBLIC,anon,authenticated,farm_terrace_664_preview;
GRANT USAGE ON SCHEMA farm_v2_terrace_read_preview TO farm_terrace_664_preview;
GRANT EXECUTE ON FUNCTION farm_v2_terrace_read_preview.read_hud(text) TO farm_terrace_664_preview;
RELEASE SAVEPOINT terrace_664_read_preview_install;
