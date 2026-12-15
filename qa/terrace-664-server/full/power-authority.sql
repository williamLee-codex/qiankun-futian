BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('terrace_tap_qa.progress_bridge') IS NULL
 OR to_regclass('core.users') IS NULL OR to_regclass('public.platform_friendships') IS NULL
 OR to_regprocedure('public.farm_v2_effective_paid_crystals(uuid)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='terrace_tap_worker_qa' AND NOT(rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls))
 THEN RAISE EXCEPTION 'TERRACE_POWER_AUTHORITY_QA_ONLY'; END IF;
END $guard$;
CREATE TABLE terrace_tap_qa.power_receipt(
 team_id uuid NOT NULL, week_key date NOT NULL, actor_id uuid NOT NULL, request_id uuid NOT NULL,
 layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12), requested_slot smallint CHECK(requested_slot BETWEEN 1 AND 110),
 control text NOT NULL CHECK(control IN('manual','auto')),
 extra numeric(4,1) NOT NULL CHECK(extra BETWEEN 0 AND 106),
 wave numeric NOT NULL CHECK(wave>=0 AND wave<=1), base int NOT NULL CHECK(base BETWEEN 30 AND 157),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(team_id,actor_id,request_id),
 FOREIGN KEY(team_id,actor_id,request_id) REFERENCES terrace_tap_qa.ordinary_seat_receipt
);
ALTER TABLE terrace_tap_qa.power_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_tap_qa.power_receipt FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
CREATE FUNCTION terrace_tap_qa.power_roll(p_extra numeric,p_wave numeric) RETURNS int
 LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF NOT coalesce(p_extra BETWEEN 0 AND 106 AND mod(p_extra*2,1)=0 AND p_wave BETWEEN 0 AND 1,false)
 THEN RAISE EXCEPTION 'TERRACE_POWER_INVALID_ROLL'; END IF;
 RETURN round(30+p_extra*(0.8+0.4*p_wave))::int;
END $$;

-- This local reader joins exact Farm tables and the preserved Platform authority
-- in a disposable database. The production connector must obtain an actor-bound
-- Platform snapshot through the existing authority gateway, not cross-connect DBs.
CREATE FUNCTION terrace_tap_qa.power_from_authoritative(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_total bigint; v_pet jsonb; v_land_n int; v_land int; v_pet_bonus int;
 v_friends int; v_farmer int; v_extra numeric;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR NOT EXISTS(SELECT FROM core.users WHERE auth_user_id=p_actor)
 OR NOT EXISTS(SELECT FROM auth.users WHERE id=p_actor)
 THEN RETURN jsonb_build_object('status','identity_unverified'); END IF;
 SELECT pet_state INTO v_pet FROM public.farm_v2_player_state WHERE user_id=p_actor::text AND first_farm_entered_at IS NOT NULL;
 IF NOT FOUND OR jsonb_typeof(v_pet->'owned') IS DISTINCT FROM 'array'
 THEN RETURN jsonb_build_object('status','farm_unavailable'); END IF;
 v_total:=public.farm_v2_effective_paid_crystals(p_actor);
 SELECT count(*)::int,coalesce(sum(CASE WHEN l.access_active AND v_total>=p.need THEN p.bonus ELSE 0 END),0)::int
  INTO v_land_n,v_land FROM public.farm_v2_land l JOIN (VALUES(1,1,0),(2,2,0),(3,3,0),(4,5,100),(5,8,300),(6,12,600)) p(id,bonus,need)
  ON p.id=l.land_id WHERE l.user_id=p_actor::text;
 IF v_land_n<>6 THEN RETURN jsonb_build_object('status','lands_unavailable'); END IF;

 -- Paid milestone ownership is reconciled to the same effective qualification
 -- as the existing Farm runtime. Do not count only active/on-duty pets, stale
 -- paid entries, JSON duplicates, or unknown pets.
 v_pet_bonus:=(CASE WHEN (v_pet->'owned') ? '尋星犬' THEN 1 ELSE 0 END)
    +(CASE WHEN (v_pet->'owned') ? '辟邪狻猊' THEN 3 ELSE 0 END)
    +(CASE WHEN v_total>=450 THEN 6 ELSE 0 END)+(CASE WHEN v_total>=799 THEN 10 ELSE 0 END);
 SELECT count(*)::int INTO v_friends FROM (
  SELECT 1 FROM public.platform_friendships
  WHERE (user_a_id=p_actor OR user_b_id=p_actor) AND status='active' AND blocked_by_user_id IS NULL LIMIT 80
 ) peers;
 -- Existing Farm entitlement, not the self-configured farmer_state field.
 v_farmer:=CASE WHEN v_total>=999 THEN 15 ELSE 0 END;
 v_extra:=v_land+v_pet_bonus+v_friends*0.5+v_farmer;
 RETURN jsonb_build_object('status','ok','land_bonus',v_land,'pet_bonus',v_pet_bonus,'friend_bonus',v_friends*0.5,
  'farmer_bonus',v_farmer,'friends_scored',v_friends,'extra',v_extra,'reference',30+v_extra);
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.power_roll(numeric,numeric),terrace_tap_qa.power_from_authoritative(uuid)
 FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

CREATE FUNCTION terrace_tap_qa.perform_authoritative_power(
 p_team uuid,p_week date,p_actor uuid,p_request uuid,p_layer int,p_slot int,p_control text,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior terrace_tap_qa.power_receipt%rowtype; prof jsonb; ticket jsonb; v_extra numeric; wave numeric; base int; p_view_actor uuid;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 OR p_control IS NULL OR p_control NOT IN('manual','auto') OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12
 OR (p_control='manual' AND (p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 110)) OR (p_control='auto' AND p_slot IS NOT NULL)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;

 PERFORM FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_layout'); END IF;
 SELECT * INTO prior FROM terrace_tap_qa.power_receipt WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request);
 IF FOUND THEN
  IF (prior.week_key,prior.layer,prior.control) IS DISTINCT FROM (p_week,p_layer,p_control) OR prior.requested_slot IS DISTINCT FROM p_slot
  THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN prior.receipt;
 END IF;
 IF EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_receipt WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request))
 THEN RETURN jsonb_build_object('status','unlinked_hit'); END IF;
 IF NOT EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE team_id=p_team AND week_key=p_week)
 THEN RETURN jsonb_build_object('status','mode_unavailable'); END IF;
 PERFORM FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND active AND joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 -- Same ordered display locks as the progression bridge, held before reading
 -- a damage modifier, avoiding a paid effect activation race.
 FOR p_view_actor IN SELECT m.actor_id FROM farm_v2_terrace.members m
   WHERE (m.team_id,m.week_key)=(p_team,p_week) AND active AND joined_at<=p_at ORDER BY m.actor_id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_view_actor::text,0));
 END LOOP;
 IF EXISTS(SELECT FROM farm_v2_terrace.tian_mark_effects WHERE (team_id,week_key,actor_id)=(p_team,p_week,p_actor)
   AND id IN('T02','T05') AND remaining>0 AND activated_at<=p_at)
 OR coalesce('05'=ANY(farm_v2_terrace.display_pieces_at(p_actor,p_at)),false)
 THEN RETURN jsonb_build_object('status','damage_modifier_pending'); END IF;

 prof:=terrace_tap_qa.power_from_authoritative(p_actor);
 IF prof->>'status' IS DISTINCT FROM 'ok' THEN RETURN jsonb_build_object('status',prof->>'status'); END IF;
 v_extra:=(prof->>'extra')::numeric;
 wave:=random()::numeric;
 base:=terrace_tap_qa.power_roll(v_extra,wave);
 ticket:=terrace_tap_qa.perform_ordinary_seat(p_team,p_week,p_actor,p_request,p_layer,p_slot,p_control,base,0,p_at);
 IF ticket->>'status' IS DISTINCT FROM 'ok' THEN RETURN ticket; END IF;
 ticket:=ticket||jsonb_build_object('reference_power',30+v_extra,'rolled_base',base);
 INSERT INTO terrace_tap_qa.power_receipt(team_id,week_key,actor_id,request_id,layer,requested_slot,control,extra,wave,base,receipt)
 VALUES(p_team,p_week,p_actor,p_request,p_layer,p_slot,p_control,v_extra,wave,base,ticket);
 RETURN ticket;
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.perform_authoritative_power(uuid,date,uuid,uuid,int,int,text,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz) FROM terrace_tap_worker_qa;
GRANT EXECUTE ON FUNCTION terrace_tap_qa.perform_authoritative_power(uuid,date,uuid,uuid,int,int,text,timestamptz) TO terrace_tap_worker_qa;
COMMIT;
