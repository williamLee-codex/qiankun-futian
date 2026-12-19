BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regprocedure('terrace_tap_qa.damage_effect_procs(text,numeric)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_T02_QA_ONLY'; END IF;
END $guard$;

DO $patch$
DECLARE sql text; marker text; patch text;
BEGIN
 SELECT pg_get_functiondef('terrace_tap_qa.damage_effect_procs(text,numeric)'::regprocedure) INTO sql;
 marker:='p_kind NOT IN(''T05'',''DING'')';
 IF cardinality(string_to_array(sql,marker))<>2 THEN RAISE EXCEPTION 'TERRACE_T02_PROC_GUARD'; END IF;
 sql:=replace(sql,marker,$p$p_kind NOT IN('T05','DING','T02')$p$);
 marker:='WHEN ''T05'' THEN 0.30 ELSE 0.10';
 IF cardinality(string_to_array(sql,marker))<>2 THEN RAISE EXCEPTION 'TERRACE_T02_PROC_BOUNDARY'; END IF;
 EXECUTE replace(sql,marker,$p$WHEN 'T05' THEN 0.30 WHEN 'T02' THEN 0.50 ELSE 0.10$p$);

 -- Use the existing authoritative seat classification inside its team lock,
 -- never a client hint; only its one normal tap can draw the chest and marks.
 SELECT pg_get_functiondef('terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)'::regprocedure) INTO sql;
 marker:='kind text; st jsonb; out jsonb;';
 IF cardinality(string_to_array(sql,marker))<>2 THEN RAISE EXCEPTION 'TERRACE_T02_SEAT_DECLARATION'; END IF;
 sql:=replace(sql,marker,marker||' t02_spent boolean:=false; t02_proc boolean:=false; t02_extra int:=0;');
 marker:=$p$ out:=terrace_tap_qa.perform_tap(p_team,p_week,p_actor,p_request,p_layer,p_slot,kind,p_base,p_extra,p_at);
 IF out->>'status' IS DISTINCT FROM 'ok' THEN RETURN out; END IF;$p$;
 IF cardinality(string_to_array(sql,marker))<>2 THEN RAISE EXCEPTION 'TERRACE_T02_SEAT_TAP'; END IF;
 patch:=$p$ BEGIN
  IF kind='mark' THEN
   t02_spent:=farm_v2_terrace.tian_strike_charge_at(p_actor,p_team,p_week,'T02',p_at);
  END IF;
  IF t02_spent THEN
   t02_proc:=terrace_tap_qa.damage_effect_procs('T02',terrace_tap_qa.damage_effect_draw('T02'));
   -- QA conversion: use the original unamplified base, no second power/bonus roll.
   IF t02_proc THEN t02_extra:=p_base; END IF;
  END IF;
  -- For authorized base/multiplier combinations, crossing the existing +314
  -- storage limit can only happen above max tile HP (400). Suppress overflow only.
  IF t02_extra>0 AND p_extra+t02_extra>314 AND p_base+314<400
  THEN RAISE EXCEPTION 'TERRACE_T02_EXTRA_EXCEEDS_EFFECTIVE_BOUND'; END IF;
  out:=terrace_tap_qa.perform_tap(p_team,p_week,p_actor,p_request,p_layer,p_slot,kind,p_base,
    CASE WHEN t02_extra>0 THEN least(314,p_extra+t02_extra) ELSE p_extra END,p_at);
  IF out->>'status' IS DISTINCT FROM 'ok' THEN RAISE SQLSTATE 'P73T2' USING MESSAGE='TERRACE_T02_REJECTED_TAP'; END IF;
 EXCEPTION WHEN SQLSTATE 'P73T2' THEN RETURN out;
 END;
 IF t02_spent THEN
  out:=out||jsonb_build_object('extra_strike',jsonb_build_object('proc',t02_proc,
   'effective',greatest(0,(out->>'dealt')::int-p_base-p_extra)));
 END IF;$p$;
 EXECUTE replace(sql,marker,patch);

 SELECT pg_get_functiondef('terrace_tap_qa.perform_authoritative_power(uuid,date,uuid,uuid,int,int,text,timestamptz)'::regprocedure) INTO sql;
 marker:=$p$ IF EXISTS(SELECT FROM farm_v2_terrace.tian_mark_effects WHERE (team_id,week_key,actor_id)=(p_team,p_week,p_actor)
   AND id='T02' AND remaining>0 AND activated_at<=p_at)
 THEN RETURN jsonb_build_object('status','damage_modifier_pending'); END IF;$p$;
 IF cardinality(string_to_array(sql,marker))<>2 THEN RAISE EXCEPTION 'TERRACE_T02_AUTHORITY_GUARD'; END IF;
 sql:=replace(sql,marker,'');
 marker:=$p$'extra_effective',greatest(0,v_dealt-base)$p$;
 IF cardinality(string_to_array(sql,marker))<>2 THEN RAISE EXCEPTION 'TERRACE_T02_AUTHORITY_RECEIPT'; END IF;
 EXECUTE replace(sql,marker,$p$'extra_effective',greatest(0,v_dealt-base-coalesce((ticket->'extra_strike'->>'effective')::int,0))$p$);
END $patch$;
COMMIT;
