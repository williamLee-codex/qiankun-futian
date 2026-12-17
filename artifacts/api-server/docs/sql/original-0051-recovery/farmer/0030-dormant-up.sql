SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $farm_production$ BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres'
 OR (SELECT system_identifier::text FROM pg_control_system()) IS DISTINCT FROM '7656985631720456337'
 OR to_regclass('public.farm_v2_player_state') IS NULL
 OR to_regnamespace('farm_v2_rewards') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='farm_v2_runtime' AND NOT rolsuper AND NOT rolcreaterole)
 OR to_regprocedure('public.farm_v2_rank_mail_preview_qa_v1()') IS NOT NULL
 OR to_regprocedure('public.farm_v2_harvest_carry_fixture_7c50(text)') IS NOT NULL
 OR to_regclass('farm_v2_rewards.farmer_growth_config') IS NOT NULL
 OR to_regclass('farm_v2_rewards.farmer_growth_event') IS NOT NULL
 OR to_regprocedure('farm_v2_rewards.farmer_growth_cutover()') IS NOT NULL
 THEN RAISE EXCEPTION 'STOP: EXACT FARM PRODUCTION CATALOG OR DORMANT INSTALL NOT VERIFIED'; END IF;
END $farm_production$;



-- Farm V2 harvest carry: production-scoped dormant installation. Do not re-run previous migrations.
-- Install dormant. Record only the Farm V2 sources of future growth/harvest,
-- never backfill old crops. A server flag may stop NEW batches without erasing
-- the historical epoch needed by already enrolled batches.
CREATE TABLE farm_v2_rewards.farmer_growth_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  is_active boolean NOT NULL DEFAULT false,
  active_from_ms bigint CHECK(active_from_ms BETWEEN 1000000000000 AND 8640000000000000),
  CHECK(NOT is_active OR active_from_ms IS NOT NULL)
);
INSERT INTO farm_v2_rewards.farmer_growth_config(singleton) VALUES (true);
CREATE TABLE farm_v2_rewards.farmer_growth_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  epoch_ms bigint NOT NULL CHECK(epoch_ms > 0),
  observed_ms bigint NOT NULL CHECK(observed_ms >= epoch_ms),
  before_sources jsonb NOT NULL CHECK(jsonb_typeof(before_sources)='object'),
  after_sources jsonb NOT NULL CHECK(jsonb_typeof(after_sources)='object'),
  CHECK(before_sources IS DISTINCT FROM after_sources)
);
CREATE INDEX farmer_growth_event_timeline
  ON farm_v2_rewards.farmer_growth_event(user_id,epoch_ms,observed_ms,id);
ALTER TABLE farm_v2_rewards.farmer_growth_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.farmer_growth_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rewards.farmer_growth_config,farm_v2_rewards.farmer_growth_event
  FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Snapshot only eligible growth and harvest identities. No balances, tokens, mail or unrelated items.
CREATE FUNCTION farm_v2_rewards.farmer_growth_sources(p_warehouse jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $sources$
  WITH input AS (
    SELECT CASE WHEN jsonb_typeof(p_warehouse#>'{workshop,activeFormation}')='string'
      THEN p_warehouse#>>'{workshop,activeFormation}' END AS equipped,
      CASE WHEN jsonb_typeof(p_warehouse#>'{workshop,formations}')='array'
        THEN p_warehouse#>'{workshop,formations}' ELSE '[]'::jsonb END AS formations,
      CASE WHEN jsonb_typeof(p_warehouse#>'{workshop,pots}')='array'
        THEN p_warehouse#>'{workshop,pots}' ELSE '[]'::jsonb END AS pots
  ),
  shown AS (
    SELECT pot, count(*) OVER (PARTITION BY pot->'species') AS count_in_slot
    FROM input CROSS JOIN LATERAL jsonb_array_elements(pots) pot
    WHERE pot->'species' IN ('1'::jsonb,'2'::jsonb,'4'::jsonb,'5'::jsonb) AND pot->'displayed'='true'::jsonb
  ),
  valid_formations AS (
    SELECT f
    FROM input CROSS JOIN LATERAL jsonb_array_elements(formations) f
    WHERE f->>'id'=input.equipped AND (
      f->'expiresAt'='null'::jsonb OR
      (jsonb_typeof(f->'expiresAt')='number' AND (f->>'expiresAt') ~ '^[1-9][0-9]{0,15}$'
        AND CASE WHEN (f->>'expiresAt') ~ '^[1-9][0-9]{0,15}$'
          THEN (f->>'expiresAt')::numeric <= 8640000000000000 ELSE false END))
  )
  SELECT jsonb_build_object('activeFormation',equipped,'formations',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',f->'id','expiresAt',f->'expiresAt') ORDER BY f->'expiresAt') FROM valid_formations
  ),'[]'::jsonb),'pots',coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id',pot->'id','species',pot->'species','grade',pot->'grade','displayed',true,'acquiredAt',0
    ) ORDER BY pot->'species') FROM shown
    WHERE count_in_slot=1 AND jsonb_typeof(pot->'id')='string' AND btrim(pot->>'id')<>''
      AND pot->>'grade' IN ('黃','玄','地','天','仙','神')
  ),'[]'::jsonb)) FROM input
$sources$;

CREATE FUNCTION farm_v2_rewards.capture_farmer_growth_sources()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $capture$
DECLARE
  epoch bigint;
  before_snapshot jsonb;
  after_snapshot jsonb;
  last_observed bigint;
  at_ms bigint;
BEGIN
  IF NEW.warehouse_state#>'{workshop}' IS NOT DISTINCT FROM OLD.warehouse_state#>'{workshop}'
    THEN RETURN NULL; END IF;
  SELECT active_from_ms INTO epoch FROM farm_v2_rewards.farmer_growth_config WHERE singleton AND is_active;
  IF epoch IS NULL THEN RETURN NULL; END IF;
  before_snapshot:=farm_v2_rewards.farmer_growth_sources(OLD.warehouse_state);
  after_snapshot:=farm_v2_rewards.farmer_growth_sources(NEW.warehouse_state);
  IF before_snapshot IS NOT DISTINCT FROM after_snapshot THEN RETURN NULL; END IF;
  SELECT e.observed_ms INTO last_observed FROM farm_v2_rewards.farmer_growth_event e
    WHERE e.user_id=NEW.user_id AND e.epoch_ms=epoch ORDER BY e.observed_ms DESC,e.id DESC LIMIT 1;
  -- Updating this Farm player already holds its row lock. Event and asset commit together.
  at_ms:=greatest(epoch,last_observed,ceil(extract(epoch FROM clock_timestamp())*1000)::bigint);
  INSERT INTO farm_v2_rewards.farmer_growth_event(user_id,epoch_ms,observed_ms,before_sources,after_sources)
    VALUES(NEW.user_id,epoch,at_ms,before_snapshot,after_snapshot);
  RETURN NULL;
END $capture$;
CREATE TRIGGER farm_v2_capture_farmer_growth
  AFTER UPDATE OF warehouse_state ON public.farm_v2_player_state
  FOR EACH ROW EXECUTE FUNCTION farm_v2_rewards.capture_farmer_growth_sources();

-- Called by the authorized Farm API while holding the player's row. Baseline
-- comes from the last event at/before the window, or pre-change sources if that
-- first transition happened later. With no recorded change, the locked row is exact.
CREATE FUNCTION farm_v2_rewards.read_farmer_growth_history(p_user text,p_since_ms bigint,p_until_ms bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $history$
DECLARE
  epoch bigint;
  window_from bigint;
  initial jsonb;
  changes jsonb;
BEGIN
  SELECT active_from_ms INTO epoch FROM farm_v2_rewards.farmer_growth_config WHERE singleton AND is_active;
  IF epoch IS NULL OR p_since_ms IS NULL OR p_until_ms IS NULL OR p_since_ms>p_until_ms OR p_until_ms<epoch
    THEN RETURN NULL; END IF;
  window_from:=greatest(epoch,p_since_ms);
  SELECT e.after_sources INTO initial FROM farm_v2_rewards.farmer_growth_event e
   WHERE e.user_id=p_user AND e.epoch_ms=epoch AND e.observed_ms<=window_from
   ORDER BY e.observed_ms DESC,e.id DESC LIMIT 1;
  IF initial IS NULL THEN
    SELECT e.before_sources INTO initial FROM farm_v2_rewards.farmer_growth_event e
     WHERE e.user_id=p_user AND e.epoch_ms=epoch AND e.observed_ms>window_from
     ORDER BY e.observed_ms,e.id LIMIT 1;
  END IF;
  IF initial IS NULL THEN
    SELECT farm_v2_rewards.farmer_growth_sources(p.warehouse_state) INTO initial
      FROM public.farm_v2_player_state p WHERE p.user_id=p_user;
  END IF;
  IF initial IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('atMs',e.observed_ms,'snapshot',e.after_sources)
    ORDER BY e.observed_ms,e.id),'[]'::jsonb) INTO changes
    FROM farm_v2_rewards.farmer_growth_event e
    WHERE e.user_id=p_user AND e.epoch_ms=epoch AND e.observed_ms>window_from AND e.observed_ms<=p_until_ms;
  RETURN jsonb_build_object('sourceVersion',2,'epochMs',epoch,'activeFromMs',window_from,'baseline',initial,'events',changes);
END $history$;

CREATE FUNCTION farm_v2_rewards.farmer_growth_cutover()
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $cutover$
  SELECT active_from_ms FROM farm_v2_rewards.farmer_growth_config WHERE singleton AND is_active;
$cutover$;

REVOKE ALL ON FUNCTION farm_v2_rewards.farmer_growth_cutover(),
  farm_v2_rewards.farmer_growth_sources(jsonb),
  farm_v2_rewards.capture_farmer_growth_sources(),
  farm_v2_rewards.read_farmer_growth_history(text,bigint,bigint)
  FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.read_farmer_growth_history(text,bigint,bigint),
  farm_v2_rewards.farmer_growth_cutover() TO farm_v2_runtime;
