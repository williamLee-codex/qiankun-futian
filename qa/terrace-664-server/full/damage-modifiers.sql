BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('terrace_tap_qa.power_receipt') IS NULL
 OR to_regprocedure('farm_v2_terrace.tian_strike_charge_at(uuid,uuid,date,text,timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_DAMAGE_MODIFIER_QA_ONLY'; END IF;
END $guard$;
CREATE FUNCTION terrace_tap_qa.damage_effect_procs(p_kind text,p_draw numeric) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF NOT coalesce(p_draw>=0 AND p_draw<=1,false) OR p_kind IS NULL OR p_kind NOT IN('T05','DING')
 THEN RAISE EXCEPTION 'TERRACE_DAMAGE_MODIFIER_INVALID_ROLL'; END IF;
 RETURN p_draw < CASE p_kind WHEN 'T05' THEN 0.30 ELSE 0.10 END;
END $$;
CREATE FUNCTION terrace_tap_qa.damage_effect_draw(p_kind text) RETURNS numeric
LANGUAGE sql VOLATILE STRICT SET search_path='' AS $$
 SELECT random()::numeric
$$;
REVOKE ALL ON FUNCTION terrace_tap_qa.damage_effect_procs(text,numeric),terrace_tap_qa.damage_effect_draw(text) FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

DO $patch$
DECLARE sql text; mark text; replacement text;
BEGIN
 SELECT pg_get_functiondef('terrace_tap_qa.perform_authoritative_power(uuid,date,uuid,uuid,int,int,text,timestamptz)'::regprocedure) INTO sql;
 mark:='base int; p_view_actor uuid;';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_DAMAGE_MODIFIER_UNKNOWN_DECLARATION'; END IF;
 sql:=replace(sql,mark,mark||' v_t05 boolean; v_ding boolean; exp boolean; t05_proc boolean:=false; ding_proc boolean:=false; multiplier int; v_dealt int;');
 mark:=$q$   AND id IN('T02','T05') AND remaining>0 AND activated_at<=p_at)
 OR coalesce('05'=ANY(farm_v2_terrace.display_pieces_at(p_actor,p_at)),false)
 THEN RETURN jsonb_build_object('status','damage_modifier_pending'); END IF;$q$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_DAMAGE_MODIFIER_UNKNOWN_GUARD'; END IF;
 replacement:=$q$   AND id='T02' AND remaining>0 AND activated_at<=p_at)
 THEN RETURN jsonb_build_object('status','damage_modifier_pending'); END IF;
 SELECT EXISTS(SELECT FROM farm_v2_terrace.tian_mark_effects WHERE (team_id,week_key,actor_id)=(p_team,p_week,p_actor)
   AND id='T05' AND remaining>0 AND activated_at<=p_at) INTO v_t05;
 v_ding:=coalesce('05'=ANY(farm_v2_terrace.display_pieces_at(p_actor,p_at)),false);
 exp:=coalesce(current_setting('terrace_tap.damage_stack_experiment',true)='three_x_test',false);
 -- Do not roll a partially approved combination outside the explicit QA setting.
 IF v_t05 AND v_ding AND NOT exp THEN RETURN jsonb_build_object('status','stacking_rule_pending'); END IF;$q$;
 sql:=replace(sql,mark,replacement);

 mark:=$q$ ticket:=terrace_tap_qa.perform_ordinary_seat(p_team,p_week,p_actor,p_request,p_layer,p_slot,p_control,base,0,p_at);
 IF ticket->>'status' IS DISTINCT FROM 'ok' THEN RETURN ticket; END IF;
 ticket:=ticket||jsonb_build_object('reference_power',30+v_extra,'rolled_base',base);$q$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_DAMAGE_MODIFIER_UNKNOWN_TAP'; END IF;
 replacement:=$q$ BEGIN
  IF v_t05 THEN
   IF NOT farm_v2_terrace.tian_strike_charge_at(p_actor,p_team,p_week,'T05',p_at)
   THEN RAISE EXCEPTION 'TERRACE_T05_CHARGE_MISMATCH'; END IF;
   t05_proc:=terrace_tap_qa.damage_effect_procs('T05',terrace_tap_qa.damage_effect_draw('T05'));
  END IF;
  IF v_ding THEN ding_proc:=terrace_tap_qa.damage_effect_procs('DING',terrace_tap_qa.damage_effect_draw('DING')); END IF;
  multiplier:=1+t05_proc::int+ding_proc::int;
  ticket:=terrace_tap_qa.perform_ordinary_seat(p_team,p_week,p_actor,p_request,p_layer,p_slot,p_control,base,base*(multiplier-1),p_at);
  IF ticket->>'status' IS DISTINCT FROM 'ok' THEN
   -- A miss on an effective tap still spends a charge. An invalid/rejected tap
   -- rolls back the charge and any effect writes, with no committed roll.
   RAISE SQLSTATE 'P73M1' USING MESSAGE='TERRACE_DAMAGE_REJECT_REPLAY';
  END IF;
 EXCEPTION WHEN SQLSTATE 'P73M1' THEN RETURN ticket;
 END;
 v_dealt:=(ticket->>'dealt')::int;
 ticket:=ticket||jsonb_build_object('reference_power',30+v_extra,'rolled_base',base,'amplification',jsonb_build_object(
   't05',t05_proc,'ding',ding_proc,'mode',CASE WHEN v_t05 AND v_ding THEN 'test_only' ELSE 'single_rule' END,
   'multiplier',multiplier,'base_effective',least(base,v_dealt),'extra_effective',greatest(0,v_dealt-base)));$q$;
 EXECUTE replace(sql,mark,replacement);
END $patch$;
COMMIT;
