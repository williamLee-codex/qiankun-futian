-- 天道事件 24 項獎勵：隔離 twin，body 與 docs/sql/candidates/0003 相同，只有守衛不同。
--
-- 逐項照 TERRACE_EVENT_ART 的核定標籤執行；只有「天道賜恩」發觸發者造化果 ×5。
-- 品階機率沿用 event_tier_for_ticket（70/16/8/4/2）；同品階六種事件各 1/6。
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'EVENT_GRANT_SYNTHETIC_ONLY'; END IF;
 IF to_regprocedure('farm_v2_terrace.event_apply_at(uuid,uuid,uuid,text,text,timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.fruit_shop_balance_at(uuid,timestamp with time zone)') IS NULL
 OR to_regclass('farm_v2_terrace.event_grants') IS NOT NULL
 THEN RAISE EXCEPTION 'EVENT_GRANT_PREREQUISITE_MISSING'; END IF;
END $guard$;

CREATE TABLE farm_v2_terrace.event_reward_catalog(
  tier text NOT NULL CHECK(tier IN ('initial','resonance','manifest','descent')),
  idx smallint NOT NULL CHECK(idx BETWEEN 1 AND 6),
  name text NOT NULL,
  label text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('none','marks_self','marks_team','zhu_self','bodhi_self',
    'creation_self','zhu_team','all_team','damage')),
  amount smallint NOT NULL CHECK(amount>=0),
  PRIMARY KEY(tier,idx)
);
INSERT INTO farm_v2_terrace.event_reward_catalog(tier,idx,name,label,kind,amount) VALUES
 ('initial',1,'靈泉洗心','天道降臨','none',0),
 ('initial',2,'清風拂塵','同心印記 1 枚','marks_self',1),
 ('initial',3,'草木感恩','仙果 +1','zhu_self',1),
 ('initial',4,'水脈初通','靈障衝擊 1 格','damage',1),
 ('initial',5,'天降甘霖','全隊仙果 +1','zhu_team',1),
 ('initial',6,'靈氣入體','天道賜印 3 枚','marks_team',3),
 ('resonance',1,'地脈共鳴','靈障衝擊 2 格','damage',2),
 ('resonance',2,'仙泉賜福','仙果 +3','zhu_self',3),
 ('resonance',3,'天地同心','同心印記 2 枚','marks_self',2),
 ('resonance',4,'菩提結緣','仙果 +1','bodhi_self',1),
 ('resonance',5,'福澤靈田','全隊仙果 +1','zhu_team',1),
 ('resonance',6,'靈光照身','天道賜印 3 枚','marks_team',3),
 ('manifest',1,'天雷破障','破障 1 格','damage',1),
 ('manifest',2,'紫氣東來','同心印記 2 枚','marks_self',2),
 ('manifest',3,'菩提賜福','仙果 +3','bodhi_self',3),
 ('manifest',4,'地湧金蓮','全隊仙果 +1','zhu_team',1),
 ('manifest',5,'造化初現','仙果 +1','creation_self',1),
 ('manifest',6,'天道垂青','天道賜印 4 枚','marks_team',4),
 ('descent',1,'九霄雷動','破障 3 格','damage',3),
 ('descent',2,'天恩普降','同心印記 3 枚','marks_self',3),
 ('descent',3,'造化賜福','仙果 +3','creation_self',3),
 ('descent',4,'萬物豐盈','全隊三果 +1','all_team',1),
 ('descent',5,'天人合一','天道賜印 5 枚','marks_team',5),
 ('descent',6,'天道賜恩','天道降臨','creation_self',5);

CREATE TABLE farm_v2_terrace.event_grants(
  actor_id uuid NOT NULL, request_id uuid NOT NULL, source_actor uuid NOT NULL,
  team_id uuid NOT NULL, week_key date NOT NULL, day_key date NOT NULL,
  tier text NOT NULL CHECK(tier IN ('none','initial','resonance','manifest','descent')),
  idx smallint NOT NULL CHECK(idx BETWEEN 0 AND 6),
  zhu smallint NOT NULL DEFAULT 0 CHECK(zhu>=0),
  bodhi smallint NOT NULL DEFAULT 0 CHECK(bodhi>=0),
  creation smallint NOT NULL DEFAULT 0 CHECK(creation>=0),
  marks smallint NOT NULL DEFAULT 0 CHECK(marks>=0),
  damaged smallint NOT NULL DEFAULT 0 CHECK(damaged>=0),
  occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
  receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
  PRIMARY KEY(actor_id,request_id)
);
CREATE UNIQUE INDEX event_grants_one_per_request ON farm_v2_terrace.event_grants(source_actor,request_id);
CREATE INDEX event_grants_actor_time ON farm_v2_terrace.event_grants(actor_id,occurred_at);
ALTER TABLE farm_v2_terrace.event_reward_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.event_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.event_reward_catalog,farm_v2_terrace.event_grants FROM PUBLIC;

-- One receipt per (trigger, request id). p_tier/p_index exist only so an isolated
-- proof can walk all 24 rows; the route never passes them.
CREATE FUNCTION farm_v2_terrace.event_grant_at(
  p_team uuid, p_actor uuid, p_request uuid, p_ambient text, p_at timestamptz,
  p_tier text DEFAULT NULL, p_index integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  prior farm_v2_terrace.event_grants%ROWTYPE; c record; rolled jsonb; run farm_v2_terrace.week_runs%ROWTYPE;
  v_tier text; v_idx smallint; rule farm_v2_terrace.event_reward_catalog%ROWTYPE; answer jsonb;
  v_seat smallint; slots integer[]; damaged smallint:=0; marks smallint:=0;
  added_zhu smallint:=0; added_bodhi smallint:=0; added_creation smallint:=0; paid jsonb;
BEGIN
  IF p_team IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
  THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
  SELECT * INTO prior FROM farm_v2_terrace.event_grants
   WHERE source_actor=p_actor AND request_id=p_request LIMIT 1;
  IF FOUND THEN
    IF prior.team_id=p_team THEN RETURN prior.receipt; END IF;
    RETURN jsonb_build_object('status','request_conflict');
  END IF;
  IF p_tier IS NULL THEN
    rolled:=farm_v2_terrace.event_apply_at(p_team,p_actor,p_request,p_ambient,'manual',p_at);
    IF rolled->>'status' NOT IN ('none','pending') THEN RETURN rolled; END IF;
    v_tier:=rolled->>'tier';
  ELSE
    v_tier:=p_tier;
  END IF;
  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF v_tier='none' THEN
    answer:=jsonb_build_object('status','none','tier','none','idx',0,'kind','none','amount',0,
      'day_key',c.day_key,'week_key',c.week_key);
    INSERT INTO farm_v2_terrace.event_grants(actor_id,request_id,source_actor,team_id,week_key,day_key,tier,idx,occurred_at,receipt)
    VALUES(p_actor,p_request,p_actor,p_team,c.week_key,c.day_key,'none',0,p_at,answer);
    RETURN answer;
  END IF;
  v_idx:=coalesce(p_index,1+floor(random()*6))::smallint;
  SELECT * INTO rule FROM farm_v2_terrace.event_reward_catalog
   WHERE event_reward_catalog.tier=v_tier AND event_reward_catalog.idx=v_idx;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
  SELECT * INTO run FROM farm_v2_terrace.week_runs
   WHERE team_id=p_team AND week_key=c.week_key AND sealed FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','no_active_layout'); END IF;
  SELECT seat_no INTO v_seat FROM farm_v2_terrace.law_seats
   WHERE team_id=p_team AND week_key=c.week_key AND occupant=p_actor AND occupied_at<=p_at;
  IF v_seat IS NULL THEN RETURN jsonb_build_object('status','not_member'); END IF;

  -- 同心印記／天道賜印 land in the event ledger: law_seat_day only accepts marks
  -- carried by real stamp hits (marks between stamp_hits and stamp_hits*5), so an
  -- event may never write there.
  IF rule.kind IN ('marks_self','marks_team') THEN
    marks:=rule.amount;
  ELSIF rule.kind='damage' THEN
    IF run.layer<13 THEN
      SELECT array_agg(slot) INTO slots FROM (
        SELECT slot FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=c.week_key
          AND layer=run.layer AND damage<capacity ORDER BY random() LIMIT rule.amount) standing;
      IF coalesce(cardinality(slots),0)>0 THEN
        paid:=farm_v2_terrace.tian_damage_apply_locked(p_team,c.week_key,p_actor,p_request,run.layer,'T06',
          slots,array_fill(1,ARRAY[cardinality(slots)]),p_at);
        damaged:=coalesce((paid->>'damage')::smallint,0);
      END IF;
    END IF;
  ELSIF rule.kind='zhu_self' THEN added_zhu:=rule.amount;
  ELSIF rule.kind='bodhi_self' THEN added_bodhi:=rule.amount;
  ELSIF rule.kind='creation_self' THEN added_creation:=rule.amount;
  ELSIF rule.kind='zhu_team' THEN added_zhu:=rule.amount;
  ELSIF rule.kind='all_team' THEN
    added_zhu:=rule.amount; added_bodhi:=rule.amount; added_creation:=rule.amount;
  END IF;

  answer:=jsonb_build_object('status','granted','tier',v_tier,'idx',v_idx,'name',rule.name,'kind',rule.kind,
    'amount',rule.amount,'marks',marks,'zhu',added_zhu,'bodhi',added_bodhi,'creation',added_creation,
    'damaged',damaged,'day_key',c.day_key,'week_key',c.week_key);

  IF rule.kind IN ('zhu_team','all_team','marks_team') THEN
    INSERT INTO farm_v2_terrace.event_grants(actor_id,request_id,source_actor,team_id,week_key,day_key,tier,idx,
      zhu,bodhi,creation,marks,damaged,occurred_at,receipt)
    SELECT m.actor_id,p_request,p_actor,p_team,c.week_key,c.day_key,v_tier,v_idx,
      added_zhu,added_bodhi,added_creation,CASE WHEN rule.kind='marks_team' THEN marks ELSE 0 END,0,p_at,answer
    FROM farm_v2_terrace.members m
    WHERE m.team_id=p_team AND m.week_key=c.week_key AND m.active AND m.joined_at<=p_at
    ON CONFLICT(actor_id,request_id) DO NOTHING;
  ELSE
    INSERT INTO farm_v2_terrace.event_grants(actor_id,request_id,source_actor,team_id,week_key,day_key,tier,idx,
      zhu,bodhi,creation,marks,damaged,occurred_at,receipt)
    VALUES(p_actor,p_request,p_actor,p_team,c.week_key,c.day_key,v_tier,v_idx,added_zhu,added_bodhi,added_creation,
      CASE WHEN rule.kind IN ('marks_self') THEN marks ELSE 0 END,damaged,p_at,answer)
    ON CONFLICT(actor_id,request_id) DO NOTHING;
  END IF;
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.event_grant_at(uuid,uuid,uuid,text,timestamp with time zone,text,integer) FROM PUBLIC;

-- The shop balance is the one place the player sees fruit, so event fruit joins it.
CREATE OR REPLACE FUNCTION farm_v2_terrace.fruit_shop_balance_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 WITH earned AS (
  SELECT coalesce(sum(r.zhu),0) z,coalesce(sum(r.bodhi),0) b,coalesce(sum(r.creation),0) c
  FROM farm_v2_terrace.base_fruit_grants r JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
  WHERE r.actor_id=p_actor AND l.cleared_at<=p_at
 ), gifted AS (
  SELECT coalesce(sum(g.zhu),0) z,coalesce(sum(g.bodhi),0) b,coalesce(sum(g.creation),0) c
  FROM farm_v2_terrace.event_grants g WHERE g.actor_id=p_actor AND g.occurred_at<=p_at
 ), spent AS (
  SELECT coalesce(sum(o.zhu),0) z,coalesce(sum(o.bodhi),0) b,coalesce(sum(o.creation),0) c
  FROM farm_v2_terrace.fruit_shop_orders o WHERE o.actor_id=p_actor AND o.ordered_at<=p_at
 )
 SELECT jsonb_build_object('zhuguo',earned.z+gifted.z-spent.z,'putiguo',earned.b+gifted.b-spent.b,
   'zaohuaguo',earned.c+gifted.c-spent.c)
 FROM earned CROSS JOIN gifted CROSS JOIN spent;
$$;
REVOKE ALL ON FUNCTION farm_v2_terrace.fruit_shop_balance_at(uuid,timestamp with time zone) FROM PUBLIC;
COMMIT;
