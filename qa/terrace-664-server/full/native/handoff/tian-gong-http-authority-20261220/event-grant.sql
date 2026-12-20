-- 天道事件獎勵入帳：隔離 twin，body 與 docs/sql/candidates/0003 相同，只有守衛不同。
--
-- 已核定內容沿用不動：24 項事件（TERRACE_EVENT_ART）與品階機率（event_tier_for_ticket）。
-- 天道賜恩只發觸發者造化果 ×5；不發印記、不破障、不發全隊獎勵。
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

CREATE TABLE farm_v2_terrace.event_grants(
  actor_id uuid NOT NULL, request_id uuid NOT NULL,
  team_id uuid NOT NULL, week_key date NOT NULL, day_key date NOT NULL,
  tier text NOT NULL CHECK(tier IN ('none','initial','resonance','manifest','descent')),
  creation smallint NOT NULL CHECK(creation IN (0,5)),
  occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
  receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
  CONSTRAINT event_grants_creation CHECK((tier='none')=(creation=0)),
  PRIMARY KEY(actor_id,request_id)
);
CREATE INDEX event_grants_actor_time ON farm_v2_terrace.event_grants(actor_id,occurred_at);
ALTER TABLE farm_v2_terrace.event_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.event_grants FROM PUBLIC;

-- One receipt per request id: a resend returns the first answer and never pays twice.
CREATE FUNCTION farm_v2_terrace.event_grant_at(
  p_team uuid, p_actor uuid, p_request uuid, p_ambient text, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  prior farm_v2_terrace.event_grants%ROWTYPE; c record; rolled jsonb; tier text; answer jsonb;
BEGIN
  IF p_team IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
  THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
  SELECT * INTO prior FROM farm_v2_terrace.event_grants WHERE actor_id=p_actor AND request_id=p_request;
  IF FOUND THEN
    IF prior.team_id=p_team THEN RETURN prior.receipt; END IF;
    RETURN jsonb_build_object('status','request_conflict');
  END IF;
  rolled:=farm_v2_terrace.event_apply_at(p_team,p_actor,p_request,p_ambient,'manual',p_at);
  IF rolled->>'status' NOT IN ('none','pending') THEN RETURN rolled; END IF;
  tier:=rolled->>'tier';
  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  answer:=jsonb_build_object('status',CASE WHEN tier='none' THEN 'none' ELSE 'granted' END,'tier',tier,
    'creation',CASE WHEN tier='none' THEN 0 ELSE 5 END,'day_key',c.day_key,'week_key',c.week_key);
  INSERT INTO farm_v2_terrace.event_grants(actor_id,request_id,team_id,week_key,day_key,tier,creation,occurred_at,receipt)
  VALUES(p_actor,p_request,p_team,c.week_key,c.day_key,tier,CASE WHEN tier='none' THEN 0 ELSE 5 END,p_at,answer);
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.event_grant_at(uuid,uuid,uuid,text,timestamp with time zone) FROM PUBLIC;

-- The shop balance is the one place the player sees fruit, so event creation fruit
-- joins it. Same arithmetic, one more approved source; no other change.
CREATE OR REPLACE FUNCTION farm_v2_terrace.fruit_shop_balance_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 WITH earned AS (
  SELECT coalesce(sum(r.zhu),0) z,coalesce(sum(r.bodhi),0) b,coalesce(sum(r.creation),0) c
  FROM farm_v2_terrace.base_fruit_grants r JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
  WHERE r.actor_id=p_actor AND l.cleared_at<=p_at
 ), gifted AS (
  SELECT coalesce(sum(g.creation),0) c FROM farm_v2_terrace.event_grants g
  WHERE g.actor_id=p_actor AND g.occurred_at<=p_at
 ), spent AS (
  SELECT coalesce(sum(o.zhu),0) z,coalesce(sum(o.bodhi),0) b,coalesce(sum(o.creation),0) c
  FROM farm_v2_terrace.fruit_shop_orders o WHERE o.actor_id=p_actor AND o.ordered_at<=p_at
 )
 SELECT jsonb_build_object('zhuguo',earned.z-spent.z,'putiguo',earned.b-spent.b,'zaohuaguo',earned.c+gifted.c-spent.c)
 FROM earned CROSS JOIN gifted CROSS JOIN spent;
$$;
REVOKE ALL ON FUNCTION farm_v2_terrace.fruit_shop_balance_at(uuid,timestamp with time zone) FROM PUBLIC;
COMMIT;
