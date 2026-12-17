-- Native layer rewards. The tile transaction must call settlement after applying
-- the final hit, under the existing team lock. No new public RPC or launch flag.
-- Rules: terrace664Spec; archived tian-gong-law-20261214 and
-- tian-gong-talismans-fruit-mixed-approved-20261214 (base-only T07 and shared carry).
BEGIN;
CREATE TABLE farm_v2_terrace.native_layer_clear_v1 (
 week date NOT NULL, team_id uuid NOT NULL, layer_no smallint NOT NULL,
 actor_id uuid NOT NULL, request_key text NOT NULL, cleared_at timestamptz NOT NULL CHECK (isfinite(cleared_at)),
 PRIMARY KEY(week,team_id,layer_no), UNIQUE(actor_id,request_key),
 FOREIGN KEY(week,team_id,layer_no) REFERENCES farm_v2_terrace.live_layers_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE farm_v2_terrace.native_layer_fruit_v1 (
 week date NOT NULL, team_id uuid NOT NULL, layer_no smallint NOT NULL, actor_id uuid NOT NULL,
 grant_id bigint NOT NULL UNIQUE REFERENCES public.farm_v2_terrace_fruit_grants(grant_id), detail jsonb NOT NULL,
 PRIMARY KEY(week,team_id,layer_no,actor_id),
 FOREIGN KEY(week,team_id,layer_no) REFERENCES farm_v2_terrace.native_layer_clear_v1
);
CREATE TABLE farm_v2_terrace.native_fruit_departures_v1 (
 week date NOT NULL, team_id uuid NOT NULL, actor_id uuid NOT NULL,
 joined_at timestamptz NOT NULL, left_at timestamptz NOT NULL CHECK (isfinite(left_at) AND left_at>=joined_at),
 earned_through smallint NOT NULL CHECK(earned_through BETWEEN 0 AND 12),
 PRIMARY KEY(week,team_id,actor_id,joined_at)
);
CREATE TABLE farm_v2_terrace.native_fruit_talisman_v1 (
 week date NOT NULL, team_id uuid NOT NULL, layer_no smallint NOT NULL, actor_id uuid NOT NULL,
 joined_at timestamptz NOT NULL, request_key text NOT NULL, spell text NOT NULL CHECK(spell IN('T07','T08','T09','T10')),
 activated_at timestamptz NOT NULL CHECK(isfinite(activated_at) AND activated_at>=joined_at),
 PRIMARY KEY(week,team_id,layer_no,actor_id), UNIQUE(actor_id,request_key),
 FOREIGN KEY(week,team_id,layer_no) REFERENCES farm_v2_terrace.live_layers_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE farm_v2_terrace.native_fruit_carry_v1 (
 actor_id uuid NOT NULL, fruit smallint NOT NULL CHECK(fruit BETWEEN 1 AND 3),
 twentieths smallint NOT NULL CHECK(twentieths BETWEEN 0 AND 19), PRIMARY KEY(actor_id,fruit)
);
ALTER TABLE farm_v2_terrace.native_layer_clear_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.native_layer_fruit_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.native_fruit_departures_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.native_fruit_talisman_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.native_fruit_carry_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_layer_clear_v1,farm_v2_terrace.native_layer_fruit_v1,
 farm_v2_terrace.native_fruit_departures_v1,farm_v2_terrace.native_fruit_talisman_v1,farm_v2_terrace.native_fruit_carry_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE UNIQUE INDEX terrace_native_layer_fruit_once_v1 ON public.farm_v2_terrace_fruit_grants(source)
 WHERE source LIKE 'terrace_layer_v1:%';

CREATE FUNCTION farm_v2_terrace.layer_base_fruit_v1(p_layer smallint) RETURNS integer[]
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $base$
 SELECT ARRAY[z,b,c] FROM (VALUES (1,6,0,0),(2,8,0,0),(3,10,2,0),(4,12,3,0),
 (5,0,4,0),(6,0,5,0),(7,0,5,1),(8,0,5,1),(9,0,0,2),(10,0,0,2),(11,10,4,2),(12,14,2,2))
 AS rewards(layer,z,b,c) WHERE layer=p_layer
$base$;

-- Record the highest layer actually paid before a true departure, not the
-- current team progress. Being offline doesn't count as leaving a seat.
CREATE FUNCTION farm_v2_terrace.capture_fruit_departure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $left$
BEGIN
 IF OLD.occupant_id IS NOT NULL AND (TG_OP='DELETE' OR OLD.occupant_id IS DISTINCT FROM NEW.occupant_id) THEN
  INSERT INTO farm_v2_terrace.native_fruit_departures_v1
  SELECT OLD.week,OLD.team_id,OLD.occupant_id,OLD.seated_at,clock_timestamp(),coalesce(max(layer_no),0)
  FROM farm_v2_terrace.native_layer_fruit_v1 WHERE (week,team_id,actor_id)=(OLD.week,OLD.team_id,OLD.occupant_id);
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $left$;
CREATE TRIGGER native_fruit_departure_v1 BEFORE UPDATE OF occupant_id OR DELETE ON farm_v2_terrace.team_seats_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.capture_fruit_departure_v1();

CREATE FUNCTION farm_v2_terrace.guard_layer_fruit_receipt_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'TERRACE_LAYER_REWARDS_IMMUTABLE'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1 m
  WHERE (actor_id,request_key,week,team_id,layer)=(NEW.actor_id,NEW.request_key,NEW.week,NEW.team_id,NEW.layer_no)
    AND operation IN('tap','damage','event') AND receipt->>'status'='ok')
 THEN RAISE EXCEPTION 'TERRACE_LAYER_CLEAR_NO_COMMITTED_ACTION'; END IF;
 RETURN NEW;
END $guard$;
CREATE CONSTRAINT TRIGGER native_layer_clear_receipt_v1 AFTER INSERT ON farm_v2_terrace.native_layer_clear_v1
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_layer_fruit_receipt_v1();
CREATE TRIGGER native_layer_clear_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_layer_clear_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_layer_fruit_receipt_v1();
CREATE TRIGGER native_layer_fruit_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_layer_fruit_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_layer_fruit_receipt_v1();

CREATE FUNCTION farm_v2_terrace.activate_native_fruit_talisman_v1(p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_spell text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $activate$
DECLARE atime timestamptz; c record; joined timestamptz; base int[]; idx int; cap int; item text;
 params jsonb; previous jsonb;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_spell IS NULL OR p_spell NOT IN ('T07','T08','T09','T10')
 THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 params:=jsonb_build_object('id',p_spell);
 previous:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'talisman',params);
 IF previous IS NOT NULL THEN RETURN previous; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed THEN RETURN '{"status":"weekly_closed"}'::jsonb; END IF;
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor)
 AND seated_at<=atime FOR UPDATE;
 IF NOT FOUND OR (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 IF (SELECT min(layer_no) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND barrier>0)
  IS DISTINCT FROM p_layer THEN RETURN '{"status":"wrong_layer"}'::jsonb; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.native_fruit_departures_v1
  WHERE (week,actor_id)=(p_week,p_actor) AND left_at<=joined AND earned_through>=p_layer)
 THEN RETURN '{"status":"no_eligible_fruit"}'::jsonb; END IF;
 idx:=array_position(ARRAY['T08','T09','T10'],p_spell);
 base:=farm_v2_terrace.layer_base_fruit_v1(p_layer);
 IF idx IS NOT NULL AND base[idx]=0 THEN RETURN '{"status":"no_eligible_fruit"}'::jsonb; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.native_fruit_talisman_v1
  WHERE (week,team_id,layer_no,actor_id)=(p_week,p_team,p_layer,p_actor))
 THEN RETURN '{"status":"layer_talisman_already_queued"}'::jsonb; END IF;
 cap:=CASE p_spell WHEN 'T10' THEN 1 WHEN 'T09' THEN 2 ELSE 3 END;
 IF (SELECT count(*) FROM farm_v2_terrace.native_fruit_talisman_v1 WHERE (week,actor_id,spell)=(p_week,p_actor,p_spell))>=cap
 THEN RETURN '{"status":"weekly_limit"}'::jsonb; END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 item:='farm_tian_gong_'||lower(p_spell);
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=greatest(updated_at,atime)
 WHERE user_id=p_actor::text AND item_id=item AND quantity>0;
 IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES(p_actor::text,item,-1,'farm_v2_terrace_fruit_talisman',p_key,atime);
 INSERT INTO farm_v2_terrace.native_fruit_talisman_v1 VALUES(p_week,p_team,p_layer,p_actor,joined,p_key,p_spell,atime);
 RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'talisman',params,
  jsonb_build_object('status','ok','activation','queued','layer',p_layer));
END $activate$;

CREATE FUNCTION farm_v2_terrace.settle_native_layer_fruit_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $settle$
DECLARE c record; s record; already farm_v2_terrace.native_layer_clear_v1%ROWTYPE;
 base int[]; amounts int[]; options int[]; chosen int; idx int; before_ int; units int; add_units int; grant_key bigint;
 effects jsonb; boosts int[]; talisman text; trail jsonb; n text[];
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_layer IS NULL
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR c.week IS DISTINCT FROM p_week OR c.weekly_closed
 OR p_layer NOT BETWEEN 1 AND 12 THEN
  RAISE EXCEPTION 'TERRACE_LAYER_SETTLEMENT_SCOPE'; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_LAYER_SETTLEMENT_SCOPE'; END IF;
 SELECT * INTO already FROM farm_v2_terrace.native_layer_clear_v1 WHERE (week,team_id,layer_no)=(p_week,p_team,p_layer);
 IF FOUND THEN
  IF (already.actor_id,already.request_key)=(p_actor,p_key) THEN RETURN true; END IF;
  RAISE EXCEPTION 'TERRACE_LAYER_ALREADY_PAID';
 END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 OR EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND layer_no<=p_layer AND barrier>0)
 OR (SELECT count(*) FROM farm_v2_terrace.native_layer_clear_v1 WHERE (week,team_id)=(p_week,p_team) AND layer_no<p_layer)<>p_layer-1
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at)
 OR to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_LAYER_SETTLEMENT_UNCONFIRMED'; END IF;
 INSERT INTO farm_v2_terrace.native_layer_clear_v1 VALUES(p_week,p_team,p_layer,p_actor,p_key,p_at);
 base:=farm_v2_terrace.layer_base_fruit_v1(p_layer);
 n:=ARRAY['zhuguo','putiguo','zaohuaguo'];
 FOR s IN SELECT occupant_id AS id,seated_at FROM farm_v2_terrace.team_seats_v1 s0
   WHERE (week,team_id)=(p_week,p_team) AND occupant_id IS NOT NULL AND seated_at<=p_at
   AND NOT EXISTS(SELECT FROM farm_v2_terrace.native_fruit_departures_v1 d
    WHERE (d.week,d.actor_id)=(p_week,s0.occupant_id) AND d.left_at<=s0.seated_at AND d.earned_through>=p_layer)
   ORDER BY occupant_id FOR UPDATE
 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||s.id::text,0));
  PERFORM FROM public.farm_v2_player_state WHERE user_id=s.id::text FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_LAYER_PLAYER_UNVERIFIED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:'||s.id::text));
  effects:=public.farm_v2_terrace_treasure_effects_at(s.id,p_at);
  boosts:=ARRAY[(effects->>'zhuguo_bonus_bps')::int,(effects->>'putiguo_bonus_bps')::int,(effects->>'zaohuaguo_bonus_bps')::int];
  IF EXISTS (SELECT FROM unnest(boosts) b WHERE b IS NULL OR b NOT IN (0,500))
  THEN RAISE EXCEPTION 'TERRACE_LAYER_DISPLAY_UNVERIFIED'; END IF;
  SELECT spell INTO talisman FROM farm_v2_terrace.native_fruit_talisman_v1
   WHERE (week,team_id,layer_no,actor_id,joined_at)=(p_week,p_team,p_layer,s.id,s.seated_at) AND activated_at<=p_at;
  chosen:=NULL; amounts:=base; trail:='{}';
  IF talisman='T07' AND random()<0.30 THEN
   SELECT array_agg(i ORDER BY i) INTO options FROM generate_series(1,3) i WHERE base[i]>0;
   chosen:=options[1+floor(random()*cardinality(options))::int];
  END IF;
  FOR idx IN 1..3 LOOP
   IF base[idx]=0 THEN CONTINUE; END IF;
   add_units:=base[idx]*(boosts[idx]/500+CASE WHEN talisman=(ARRAY['T08','T09','T10'])[idx] THEN 6 ELSE 0 END);
   IF chosen=idx THEN amounts[idx]:=2*base[idx]; END IF;
   IF add_units=0 THEN CONTINUE; END IF;
   SELECT twentieths INTO before_ FROM farm_v2_terrace.native_fruit_carry_v1 WHERE (actor_id,fruit)=(s.id,idx);
   units:=coalesce(before_,0)+add_units;
   INSERT INTO farm_v2_terrace.native_fruit_carry_v1 VALUES(s.id,idx,units%20)
   ON CONFLICT(actor_id,fruit) DO UPDATE SET twentieths=excluded.twentieths;
   amounts[idx]:=amounts[idx]+units/20;
   trail:=trail||jsonb_build_object(n[idx],units%20);
  END LOOP;
  INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source,cleared_at)
   VALUES(s.id,amounts[1],amounts[2],amounts[3],'terrace_layer_v1:'||p_week::text||':'||p_team::text||':'||p_layer::text||':'||s.id::text,p_at)
   RETURNING grant_id INTO grant_key;
  INSERT INTO farm_v2_terrace.native_layer_fruit_v1 VALUES(p_week,p_team,p_layer,s.id,grant_key,
   jsonb_build_object('base',base,'credited',amounts,'talisman',talisman,'t07_fruit',n[chosen],'carry_twentieths',trail));
 END LOOP;
 IF p_layer=12 THEN
  INSERT INTO farm_v2_terrace.live_gonggong_v1 VALUES(p_week,p_team,true,0)
  ON CONFLICT(week,team_id) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_GONGGONG_ALREADY_STARTED'; END IF;
 END IF;
 RETURN true;
END $settle$;
REVOKE ALL ON FUNCTION farm_v2_terrace.layer_base_fruit_v1(smallint),farm_v2_terrace.capture_fruit_departure_v1(),
 farm_v2_terrace.guard_layer_fruit_receipt_v1(),
 farm_v2_terrace.activate_native_fruit_talisman_v1(uuid,text,uuid,date,smallint,text),
 farm_v2_terrace.settle_native_layer_fruit_v1(uuid,text,uuid,date,smallint,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
