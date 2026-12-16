-- Staging-only projection enhancement; no mutation or scheduler is installed.
-- A terrain hint does not grant an effective seat hit, event, spell or reward.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'farm_v2_terrace_664_stage'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('farm_v2.terrace_664_stage',true) IS DISTINCT FROM 'verified-local-stage'
 OR to_regprocedure('farm_v2_terrace_read_stage.read_hud(text)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_664_STAGE_PREREQUISITE'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION farm_v2_terrace_read_stage.read_hud(p_actor text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid; local_at timestamp:=statement_timestamp() AT TIME ZONE 'Asia/Taipei';
 v_week date:=date_trunc('week',local_at)::date; result jsonb;
BEGIN
 IF current_database()<>'farm_v2_terrace_664_stage' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT EXISTS(SELECT 1 FROM farm_v2_terrace_read_stage.release_gate WHERE singleton AND enabled)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 actor:=public.farm_v2_resolve_verified_wallet_owner(p_actor);
 IF actor IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 IF local_at<v_week+time '08:00' THEN
  IF local_at>=v_week+time '05:00' THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
  v_week:=v_week-7;
 END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('team_id',b.team_id,'name',b.team_name,
  'layer',b.layer,'layout_version',b.layout_version,'obstacles',g.rows,'terrain_auto_slot',g.auto_slot,'buzhou',b.layer=13) ORDER BY b.team_id),'[]'::jsonb) INTO result
 FROM farm_v2_terrace_read_stage.member m
 JOIN farm_v2_terrace_read_stage.board b ON (b.team_id,b.week_key)=(m.team_id,m.week_key)
 CROSS JOIN LATERAL(
   SELECT count(*) FILTER(WHERE t.max_hp=120) AS soil,count(*) FILTER(WHERE t.max_hp=250) AS roots,count(*) FILTER(WHERE t.max_hp=400) AS rocks,max(t.slot) AS last_slot, coalesce(jsonb_agg(jsonb_build_object('slot',t.slot,'row',t.row_no,'column',t.col_no,
       'water_edge',t.water_edge,'hp',t.hp,'max_hp',t.max_hp,'terrain_targetable',t.targetable) ORDER BY t.slot),'[]'::jsonb) AS rows, (array_agg(t.slot ORDER BY t.hp DESC,t.slot) FILTER(WHERE t.targetable))[1] AS auto_slot
   FROM (
     SELECT x.*, x.hp>0 AND (x.water_edge OR EXISTS(
      SELECT 1 FROM farm_v2_terrace_read_stage.tile y
      WHERE (y.team_id,y.week_key,y.layer)=(x.team_id,x.week_key,x.layer)
        AND y.hp=0 AND abs(x.row_no-y.row_no)+abs(x.col_no-y.col_no)=1
     )) AS targetable
     FROM farm_v2_terrace_read_stage.tile x WHERE (x.team_id,x.week_key,x.layer)=(b.team_id,b.week_key,b.layer)
   ) t
 ) g
 WHERE m.actor_id=actor AND m.active AND m.week_key=v_week AND b.sealed
 AND g.soil=(ARRAY[12,14,15,16,22,24,28,32,34,37,38,41,0])[b.layer]
 AND g.roots=(ARRAY[4,4,6,8,12,16,21,24,28,32,36,43,0])[b.layer]
 AND g.rocks=(ARRAY[0,1,1,1,2,4,5,8,14,19,26,36,0])[b.layer]
 AND coalesce(g.last_slot,0)=jsonb_array_length(g.rows);
 IF jsonb_array_length(result)>3 THEN RETURN jsonb_build_object('status','roster_unavailable'); END IF;
 RETURN jsonb_build_object('status','ready','teams',result);
END $$;
COMMIT;
