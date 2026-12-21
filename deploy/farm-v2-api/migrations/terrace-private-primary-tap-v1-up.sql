-- Commit a canonical primary tap under the existing seat, receipt, team and
-- score locks. The exact owner-owned effect resolver must be separately
-- installed and must settle treasure and explicitly keep daily events separate in this same
-- transaction. A missing or unverified resolver never spends a hit.
BEGIN;
CREATE FUNCTION farm_v2_terrace.apply_primary_same_tile_damage_v1(
 p_barrier integer,p_base integer,p_primary integer,p_extra integer,p_kind text
) RETURNS integer LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $damage$
DECLARE first_hit integer;
BEGIN
 IF p_barrier<1 OR p_base NOT BETWEEN 30 AND 157 OR p_primary NOT BETWEEN p_base AND p_base*3
 OR p_kind NOT IN ('mark','assist') OR p_extra NOT IN (0,p_base) OR (p_kind='assist' AND p_extra<>0)
 THEN RAISE EXCEPTION 'TERRACE_T02_EFFECT_UNVERIFIED'; END IF;
 first_hit:=least(p_barrier,p_primary);
 RETURN first_hit+least(p_barrier-first_hit,p_extra);
END $damage$;
REVOKE ALL ON FUNCTION farm_v2_terrace.apply_primary_same_tile_damage_v1(integer,integer,integer,integer,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_private_primary_tap_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_auto boolean
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $tap$
DECLARE
 locked jsonb; effect jsonb; r jsonb; resolver regprocedure; owner_oid oid;
 atime timestamptz; day_key date; locked_slot smallint; seat_id smallint;
 barrier_before integer; barrier_after integer; base integer; rolled integer; hit integer; t02_damage integer; mark_effect jsonb;
 gain integer; score integer; marks_used integer; assist_used integer; assist_limit integer;
 use_seat_marks boolean; primary_kind text; last_tile boolean; payout_ok boolean; stamps_left integer; assists_left integer;
BEGIN
 -- Prefix and targeting mode are bound by the protected manual entry or private daily batch.
 IF p_key IS NULL OR p_auto IS NULL OR (p_key LIKE 'auto-hunt:v1:%')<>p_auto
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 locked:=farm_v2_terrace.begin_clock_safe_tap_v1(p_actor,p_key,p_team,p_week,p_layer,p_slot,p_auto);
 IF locked->>'status'='replay' THEN RETURN locked->'receipt'; END IF;
 IF locked->>'status' IN ('wrong_layer','daily_limit','weekly_closed','slot_not_strikeable')
 THEN RETURN jsonb_build_object('status',locked->>'status'); END IF;
 IF locked->>'status' IS DISTINCT FROM 'ok' THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;

 resolver:=to_regprocedure('farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamp with time zone)');
 SELECT relowner INTO owner_oid FROM pg_class WHERE oid='farm_v2_terrace.live_tiles_v1'::regclass;
 IF resolver IS NULL OR to_regclass('terrace_chest.native_tap_links_v1') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=resolver AND p.proowner=owner_oid
   AND p.prokind='f' AND NOT p.prosecdef AND p.prorettype='jsonb'::regtype
   AND 'search_path=pg_catalog'=ANY(p.proconfig)
   AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0)
   AND NOT has_function_privilege('farm_v2_runtime',p.oid,'EXECUTE')
   AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
   AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
   AND NOT has_function_privilege('anon',p.oid,'EXECUTE'))
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 atime:=(locked->>'authorityAt')::timestamptz;
 day_key:=(locked->>'day')::date;
 locked_slot:=(locked->>'slot')::smallint;
 seat_id:=(locked->>'seatNo')::smallint;
 barrier_before:=(locked->>'barrier')::integer;
 primary_kind:=locked->>'kind';
 marks_used:=(locked->>'markTaps')::integer;
 assist_used:=(locked->>'assistTaps')::integer;
 assist_limit:=(locked->>'assistLimit')::integer;
 last_tile:=NOT EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1
  WHERE (week,team_id,layer_no)=(p_week,p_team,p_layer) AND slot<>locked_slot AND barrier>0);
 EXECUTE 'select farm_v2_terrace.resolve_primary_tap_commit_authority_v1($1,$2,$3,$4,$5,$6,$7,$8)'
   INTO effect USING p_actor,p_key,p_team,p_week,p_layer,locked_slot,primary_kind,atime;
 IF effect->'eventSettled' IS DISTINCT FROM 'true'::jsonb
 OR effect->'event' IS DISTINCT FROM 'null'::jsonb
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EVENT_MUST_BE_SEPARATE'; END IF;
 -- Only authoritative primary-only effects are supported; there is no fake
 -- no-drop, no-event, or final-layer payout default. Any resolver refusal
 -- throws so writes it attempted cannot leak into a parent transaction.
 IF jsonb_typeof(effect) IS DISTINCT FROM 'object'
  OR effect->'primaryOnly' IS DISTINCT FROM 'true'::jsonb
  OR effect->'treasureSettled' IS DISTINCT FROM 'true'::jsonb
  OR NOT EXISTS(SELECT FROM terrace_chest.native_tap_links_v1 l
    JOIN farm_v2_terrace_sealed_private.awards a ON (a.owner_id,a.id)=(l.actor_id,l.award_id)
    WHERE (l.actor_id,l.request_key)=(p_actor,p_key) AND a.source_kind='tap' AND a.ordinal=1)
  OR jsonb_typeof(effect->'baseStrike') IS DISTINCT FROM 'number' OR effect->>'baseStrike' !~ '^[0-9]{2,3}$'
  OR jsonb_typeof(effect->'primaryDamage') IS DISTINCT FROM 'number' OR effect->>'primaryDamage' !~ '^[0-9]{2,3}$'
  OR jsonb_typeof(effect->'marks') IS DISTINCT FROM 'number' OR effect->>'marks' !~ '^[0-9]{1,3}$'
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_AUTHORITY_UNCONFIRMED'; END IF;
 base:=(effect->>'baseStrike')::int;
 rolled:=(effect->>'primaryDamage')::int;
 gain:=(effect->>'marks')::int;
 IF base NOT BETWEEN 30 AND 157 OR rolled<base OR rolled>base*3
  OR (primary_kind='assist' AND gain<>0)
  OR (primary_kind='mark' AND gain=0)
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_AUTHORITY_UNCONFIRMED'; END IF;
 -- T02 is a damage-only continuation on this locked tile, with no extra
 -- request/roll/marks/allowance/award. It may contribute to Harmony damage,
 -- but the personal score below still reserves only the effective base hit.
 IF to_regclass('farm_v2_terrace.native_mark_effect_uses_v1') IS NULL THEN
  RAISE EXCEPTION 'TERRACE_T02_EFFECT_UNVERIFIED'; END IF;
 SELECT result INTO mark_effect FROM farm_v2_terrace.native_mark_effect_uses_v1
 WHERE (actor_id,request_key,week,team_id)=(p_actor,p_key,p_week,p_team);
 IF NOT FOUND OR mark_effect->>'primaryKind' IS DISTINCT FROM primary_kind
 OR jsonb_typeof(mark_effect->'marks') IS DISTINCT FROM 'number'
 OR jsonb_typeof(mark_effect->'extraDamageOnly') IS DISTINCT FROM 'number'
 OR mark_effect->>'marks' IS DISTINCT FROM gain::text
 OR mark_effect->>'extraDamageOnly' !~ '^(0|[1-9][0-9]{1,2})$'
 THEN RAISE EXCEPTION 'TERRACE_T02_EFFECT_UNVERIFIED'; END IF;
 t02_damage:=(mark_effect->>'extraDamageOnly')::integer;
 hit:=farm_v2_terrace.apply_primary_same_tile_damage_v1(barrier_before,base,rolled,t02_damage,primary_kind);
 barrier_after:=barrier_before-hit;
 IF hit<=0 OR (last_tile AND barrier_after=0
  AND to_regprocedure('farm_v2_terrace.settle_native_layer_fruit_v1(uuid,text,uuid,date,smallint,timestamptz)') IS NULL)
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_LAYER_PAYOUT_UNCONFIRMED'; END IF;

 score:=farm_v2_terrace.reserve_personal_score_v1(
   p_actor,p_key,p_team,p_week,p_layer,atime,primary_kind,base,barrier_before);
 IF score>0 THEN
  INSERT INTO farm_v2_terrace.break_score_occurrence_v1(actor_id,request_key,occurred_at) VALUES(p_actor,p_key,atime);
 END IF;
 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=barrier_after
  WHERE (week,team_id,layer_no,slot,barrier)=(p_week,p_team,p_layer,locked_slot,barrier_before);
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_PRIMARY_TILE_CHANGED'; END IF;
 IF last_tile AND barrier_after=0 THEN
  EXECUTE 'select farm_v2_terrace.settle_native_layer_fruit_v1($1,$2,$3,$4,$5,$6)'
   INTO payout_ok USING p_actor,p_key,p_team,p_week,p_layer,atime;
  IF payout_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'TERRACE_PRIMARY_LAYER_PAYOUT_UNCONFIRMED'; END IF;
 END IF;
 stamps_left:=3-marks_used-CASE WHEN primary_kind='mark' THEN 1 ELSE 0 END;
 assists_left:=greatest(0,assist_limit-assist_used-CASE WHEN primary_kind='assist' THEN 1 ELSE 0 END);
 INSERT INTO farm_v2_terrace.live_seat_day_v1 AS q(week,team_id,seat_no,day,mark_taps,assist_taps)
 VALUES(p_week,p_team,seat_id,day_key,
  marks_used+CASE WHEN primary_kind='mark' THEN 1 ELSE 0 END,
  assist_used+CASE WHEN primary_kind='assist' THEN 1 ELSE 0 END)
 ON CONFLICT(week,team_id,seat_no,day) DO UPDATE
 SET mark_taps=excluded.mark_taps,assist_taps=excluded.assist_taps
 WHERE q.mark_taps=marks_used AND q.assist_taps=assist_used;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_PRIMARY_QUOTA_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.live_team_scores_v1 AS q(week,team_id,harmony) VALUES(p_week,p_team,hit)
 ON CONFLICT(week,team_id) DO UPDATE SET harmony=q.harmony+excluded.harmony;
 use_seat_marks:=to_regprocedure('farm_v2_terrace.record_native_seat_marks_v1(uuid,text,timestamp with time zone)') IS NOT NULL;
 INSERT INTO farm_v2_terrace.live_actor_team_scores_v1 AS q(week,team_id,actor_id,marks,effective_base_breaks)
 VALUES(p_week,p_team,p_actor,CASE WHEN use_seat_marks THEN 0 ELSE gain END,score)
 ON CONFLICT(week,team_id,actor_id) DO UPDATE SET marks=q.marks+excluded.marks,
    effective_base_breaks=q.effective_base_breaks+excluded.effective_base_breaks;
 r:=jsonb_build_object('status','ok','slot',locked_slot,'kind',primary_kind,'damage',hit,
   'barrier_left',barrier_after,'cleared',barrier_after=0,'marks',gain,'event',NULL,
   'quota',jsonb_build_object('stamp_remaining',stamps_left,'assist_remaining',assists_left,'remaining',stamps_left+assists_left));
 r:=farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'tap',locked->'receiptParameters',r);
 IF use_seat_marks AND gain>0 THEN
  PERFORM farm_v2_terrace.record_native_seat_marks_v1(p_actor,p_key,atime);
 END IF;
 RETURN r;
END $tap$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
