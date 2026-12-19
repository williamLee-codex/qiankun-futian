BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('terrace_tap_qa.progress_bridge') IS NULL OR to_regclass('farm_v2_terrace.event_interactions') IS NULL
 OR to_regclass('farm_v2_terrace.tian_gong_usage') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_CROSS_EFFECTS_QA_ONLY'; END IF;
END $guard$;
CREATE TABLE terrace_tap_qa.event_damage_mapping (
 ambient text NOT NULL CHECK(farm_v2_terrace.event_allowed_ambient(ambient)),
 tier text NOT NULL CHECK(tier IN ('initial','resonance','manifest','descent')),
 effect text NOT NULL CHECK(effect IN ('chip_1','chip_2','clear_1','clear_3')),
 PRIMARY KEY(ambient,tier)
);
-- No guessed catalogue rows. Native events still close as 'none' or 'pending'
-- except when a rule has been supplied in this isolated mapping.
CREATE TABLE terrace_tap_qa.spell_damage_receipt (
 actor_id uuid NOT NULL,request_id uuid NOT NULL,team_id uuid NOT NULL,week_key date NOT NULL,
 layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),kind text NOT NULL CHECK(kind IN('T04','T06')),
 requested_slot smallint CHECK(requested_slot BETWEEN 1 AND 110),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(actor_id,request_id),
 FOREIGN KEY(actor_id,request_id) REFERENCES farm_v2_terrace.tian_gong_usage,
 CONSTRAINT new_spell_target_shape CHECK ((kind='T04')=(requested_slot IS NOT NULL))
);
ALTER TABLE terrace_tap_qa.event_damage_mapping ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_tap_qa.spell_damage_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_tap_qa.event_damage_mapping,terrace_tap_qa.spell_damage_receipt FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

CREATE FUNCTION terrace_tap_qa.cross_damage_amount(p_units int,p_roll numeric) RETURNS int
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE lo int; hi int;
BEGIN
 IF p_units IS NULL OR p_units NOT IN(1,2) OR NOT coalesce(p_roll BETWEEN 0 AND 1,false)
 THEN RAISE EXCEPTION 'TERRACE_CROSS_ROLL_INVALID'; END IF;
 lo:=80*p_units; hi:=120*p_units;
 RETURN least(hi,lo+floor((hi-lo+1)*p_roll)::int);
END $$;
CREATE FUNCTION terrace_tap_qa.cross_damage_roll() RETURNS numeric
LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT random()::numeric $$;

CREATE FUNCTION terrace_tap_qa.lock_new_display_roster(p_team uuid,p_week date,p_at timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE a uuid;
BEGIN
 FOR a IN SELECT actor_id FROM farm_v2_terrace.members
  WHERE (team_id,week_key)=(p_team,p_week) AND active AND joined_at<=p_at ORDER BY actor_id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||a::text,0));
 END LOOP;
END $$;

-- Caller holds the team row and owns the real event or native talisman request.
-- Each target is selected once, never from other layers. No chest or seat qualification.
CREATE FUNCTION terrace_tap_qa.cross_apply_locked(
 p_team uuid,p_actor uuid,p_week date,p_layer int,p_kind text,p_slot int,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE t record; max_target int; v_count int:=0; want int; points int:=0; out jsonb;
 steps jsonb:='[]'::jsonb; finish jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR p_kind IS NULL OR p_kind NOT IN('T04','T06','chip_1','chip_2','clear_1','clear_3')
 OR (p_kind='T04')<>(p_slot IS NOT NULL) OR p_layer NOT BETWEEN 1 AND 12
 THEN RAISE EXCEPTION 'TERRACE_CROSS_EFFECTS_QA_ONLY'; END IF;
 max_target:=CASE WHEN p_kind IN('T06','clear_3') THEN 3 ELSE 1 END;
 FOR t IN SELECT x.slot,x.hp
  FROM terrace_spirit_qa.tile x JOIN farm_v2_terrace.obstacles o USING(team_id,week_key,layer,slot)
  WHERE (x.team_id,x.week_key,x.layer)=(p_team,p_week,p_layer) AND x.hp>0
   AND (p_slot IS NULL OR (x.slot=p_slot AND o.material='rock'))
  ORDER BY random() LIMIT max_target LOOP
  want:=CASE p_kind WHEN 'T06' THEN terrace_tap_qa.cross_damage_amount(1,terrace_tap_qa.cross_damage_roll())
    WHEN 'chip_1' THEN terrace_tap_qa.cross_damage_amount(1,terrace_tap_qa.cross_damage_roll())
    WHEN 'chip_2' THEN terrace_tap_qa.cross_damage_amount(2,terrace_tap_qa.cross_damage_roll()) ELSE t.hp END;
  out:=terrace_spirit_qa.apply(p_team,p_week,p_actor,gen_random_uuid(),p_layer,t.slot,
     CASE WHEN p_kind IN('T04','T06') THEN 'spell' ELSE 'event' END,want,0,p_at);
  IF out->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'TERRACE_CROSS_TARGET_CHANGED:%',out->>'status'; END IF;
  points:=points+(out->>'dealt')::int;v_count:=v_count+1;
  steps:=steps||jsonb_build_array(jsonb_build_object('slot',t.slot,'hp',(out->>'hp')::int,'requested',want,'dealt',(out->>'dealt')::int));
  finish:=out;
 END LOOP;
 IF v_count=0 THEN RETURN jsonb_build_object('status','no_target'); END IF;
 RETURN jsonb_build_object('status','ok','effect',p_kind,'layer',p_layer,'targets',steps,'team_points',points,'personal_points',0,
  'layer_cleared',coalesce((finish->>'layer_cleared')::boolean,false),'next_layer',coalesce((finish->>'next_layer')::int,p_layer),
  'water_gate_open',coalesce((finish->>'water_gate_open')::boolean,false),'buzhou_open',coalesce((finish->>'buzhou_open')::boolean,false));
END $$;

CREATE FUNCTION terrace_tap_qa.spirit_use_damage_spell(p_actor uuid,p_key uuid,p_team uuid,p_id text,p_week date,p_layer int,p_slot int,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c record; v_week farm_v2_terrace.week_runs%rowtype; prior terrace_tap_qa.spell_damage_receipt%rowtype; debit jsonb; result jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_key IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_week IS NULL
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_id IS NULL OR p_id NOT IN('T04','T06')
 OR (p_id='T04' AND (p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 110)) OR (p_id='T06' AND p_slot IS NOT NULL)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO v_week FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(p_team,p_week) AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_layout'); END IF;
 SELECT * INTO prior FROM terrace_tap_qa.spell_damage_receipt WHERE (actor_id,request_id)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.team_id,prior.week_key,prior.layer,prior.kind) IS DISTINCT FROM (p_team,p_week,p_layer,p_id)
   OR prior.requested_slot IS DISTINCT FROM p_slot THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN prior.receipt;
 END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.opens IS DISTINCT FROM true OR c.week_key IS DISTINCT FROM p_week THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF NOT EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE (team_id,week_key)=(p_team,p_week)) THEN RETURN jsonb_build_object('status','mode_unavailable'); END IF;
 IF v_week.layer<>p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.members WHERE (team_id,week_key,actor_id)=(p_team,p_week,p_actor) AND active AND joined_at<=p_at)
 THEN RETURN jsonb_build_object('status','not_member'); END IF;
 IF NOT EXISTS(SELECT FROM terrace_spirit_qa.tile x JOIN farm_v2_terrace.obstacles o USING(team_id,week_key,layer,slot)
  WHERE (x.team_id,x.week_key,x.layer)=(p_team,p_week,p_layer) AND x.hp>0 AND (p_slot IS NULL OR (x.slot=p_slot AND o.material='rock')))
 THEN RETURN jsonb_build_object('status','invalid_target'); END IF;
 PERFORM terrace_tap_qa.lock_new_display_roster(p_team,p_week,p_at);
 IF EXISTS(SELECT FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_key)
 THEN RETURN jsonb_build_object('status','unlinked_use'); END IF;
 debit:=farm_v2_terrace.tian_gong_debit_proof_at(p_actor,p_key,p_team,p_id,p_at);
 IF debit->>'status' IS DISTINCT FROM 'ok' THEN RETURN debit; END IF;
 result:=terrace_tap_qa.cross_apply_locked(p_team,p_actor,p_week,p_layer,p_id,p_slot,p_at);
 IF result->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'TERRACE_CROSS_NO_EFFECT_AFTER_DEBIT'; END IF;
 result:=result||jsonb_build_object('id',p_id,'effects_enabled',true,'inventory',debit);
 INSERT INTO terrace_tap_qa.spell_damage_receipt VALUES(p_actor,p_key,p_team,p_week,p_layer,p_id,p_slot,result);
 RETURN result;
END $$;

CREATE FUNCTION terrace_tap_qa.natural_cross_on_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE effect_code text; live_layer int; details jsonb;
BEGIN
 IF NEW.tier='none' OR NOT EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE (team_id,week_key)=(NEW.team_id,NEW.week_key))
 THEN RETURN NEW; END IF;
 SELECT effect INTO effect_code FROM terrace_tap_qa.event_damage_mapping WHERE (ambient,tier)=(NEW.ambient_id,NEW.tier);
 IF NOT FOUND THEN RETURN NEW; END IF;
 SELECT layer INTO live_layer FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(NEW.team_id,NEW.week_key) AND sealed FOR UPDATE;
 -- Never turn a Buzhou event into unapproved damage/fruit/score.
 IF live_layer IS NULL OR live_layer=13 THEN RETURN NEW; END IF;
 details:=terrace_tap_qa.cross_apply_locked(NEW.team_id,NEW.actor_id,NEW.week_key,live_layer,effect_code,NULL,NEW.occurred_at);
 IF details->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'TERRACE_NATURAL_DAMAGE_NOT_APPLIED'; END IF;
 NEW.receipt:=NEW.receipt||jsonb_build_object('obstacle_effect',details);
 RETURN NEW;
END $$;
CREATE TRIGGER spirit_natural_damage BEFORE INSERT ON farm_v2_terrace.event_interactions FOR EACH ROW
 EXECUTE FUNCTION terrace_tap_qa.natural_cross_on_insert();

DO $patch$
DECLARE sql text; mark text; swap text;
BEGIN
 SELECT pg_get_functiondef('farm_v2_terrace.tian_gong_approved_use_at(uuid,uuid,uuid,date,text,int,int,timestamptz)'::regprocedure) INTO sql;
 mark:=$p$ IF p_id IN('T04','T06') THEN
   RETURN farm_v2_terrace.tian_damage_use_at(p_actor,p_key,p_team,p_id,p_week,p_layer,p_slot,p_at);$p$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_CROSS_UNKNOWN_SPELL_DISPATCH'; END IF;
 swap:=$p$ IF p_id IN('T04','T06') THEN
   IF EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE (team_id,week_key)=(p_team,p_week)) THEN
    RETURN terrace_tap_qa.spirit_use_damage_spell(p_actor,p_key,p_team,p_id,p_week,p_layer,p_slot,p_at);
   END IF;
   RETURN farm_v2_terrace.tian_damage_use_at(p_actor,p_key,p_team,p_id,p_week,p_layer,p_slot,p_at);$p$;
 EXECUTE replace(sql,mark,swap);

 SELECT pg_get_functiondef('farm_v2_terrace.event_apply_at(uuid,uuid,uuid,text,text,timestamptz)'::regprocedure) INTO sql;
 mark:=$p$PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));$p$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_CROSS_UNKNOWN_EVENT_LOCK'; END IF;
 swap:=$p$IF EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE (team_id,week_key)=(p_team,c.week_key)) THEN
  PERFORM terrace_tap_qa.lock_new_display_roster(p_team,c.week_key,p_at);
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 END IF;$p$;
 sql:=replace(sql,mark,swap);
 mark:='VALUES(p_team,c.week_key,p_actor,c.day_key,p_request,p_ambient,p_source,tier,wheel,p_at,answer);';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_CROSS_UNKNOWN_EVENT_RECEIPT'; END IF;
 EXECUTE replace(sql,mark,'VALUES(p_team,c.week_key,p_actor,c.day_key,p_request,p_ambient,p_source,tier,wheel,p_at,answer) RETURNING receipt INTO answer;');
END $patch$;

REVOKE ALL ON FUNCTION terrace_tap_qa.cross_damage_amount(int,numeric),terrace_tap_qa.cross_damage_roll(),
 terrace_tap_qa.lock_new_display_roster(uuid,date,timestamptz),
 terrace_tap_qa.cross_apply_locked(uuid,uuid,date,int,text,int,timestamptz),
 terrace_tap_qa.spirit_use_damage_spell(uuid,uuid,uuid,text,date,int,int,timestamptz),
 terrace_tap_qa.natural_cross_on_insert() FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
COMMIT;
