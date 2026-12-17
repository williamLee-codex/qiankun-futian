BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('terrace_tap_qa.spell_damage_receipt') IS NULL OR to_regclass('farm_v2_terrace.rank_week_snapshots') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_TEAM_RANK_QA_ONLY'; END IF;
END $guard$;

CREATE FUNCTION terrace_tap_qa.spirit_team_week(p_week date) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE week_key=p_week)
$$;

CREATE FUNCTION terrace_tap_qa.team_spirit_basis_at(p_week date,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE starts timestamptz; cutoff timestamptz; out jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 starts:=(p_week+time '08:00') AT TIME ZONE 'Asia/Taipei';
 cutoff:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 IF NOT terrace_rank_break_qa.covered(p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.week_runs w LEFT JOIN terrace_tap_qa.progress_bridge b USING(team_id,week_key)
   WHERE w.week_key=p_week AND w.sealed AND b.team_id IS NULL)
 THEN RETURN jsonb_build_object('status','coverage_missing'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.tian_damage_history WHERE week_key=p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE week_key=p_week AND layer<13)
 OR EXISTS(SELECT FROM farm_v2_terrace.law_clock WHERE week_key=p_week AND last_action>p_at)
 OR EXISTS(SELECT FROM terrace_spirit_qa.hit h WHERE h.week_key=p_week AND (
   h.occurred_at IS NULL OR h.occurred_at<starts OR h.occurred_at>=cutoff OR h.occurred_at>p_at
   OR h.receipt->>'status' IS DISTINCT FROM 'ok' OR (h.receipt->>'dealt')::int IS NULL
   OR (h.receipt->>'dealt')::int NOT BETWEEN 1 AND 400 OR h.receipt->>'dealt' IS DISTINCT FROM h.receipt->>'team_points'
   OR (h.source IN('mark','assist') AND NOT EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_receipt z
     WHERE (z.team_id,z.week_key,z.actor_id,z.request_id)=(h.team_id,h.week_key,h.actor_id,h.request_id)
       AND z.receipt->>'kind'=h.source AND z.receipt->>'dealt'=h.receipt->>'dealt'))))
 OR EXISTS(SELECT FROM terrace_spirit_qa.tile t LEFT JOIN LATERAL (
   SELECT sum((h.receipt->>'dealt')::int) total FROM terrace_spirit_qa.hit h
   WHERE (h.team_id,h.week_key,h.layer,h.slot)=(t.team_id,t.week_key,t.layer,t.slot)) h ON true
   WHERE t.week_key=p_week AND t.max_hp-t.hp<>coalesce(h.total,0))
 THEN RETURN jsonb_build_object('status','basis_incomplete'); END IF;

 -- Cross-tile points come from the individual HP transitions, never added a
 -- second time from the enclosing spell/event. Reconcile grouped transaction
 -- totals, split by actor/team/layer/time even if requests share a timestamp.
 IF EXISTS(
  WITH receipts AS (
   SELECT z.team_id,z.actor_id,z.layer,u.used_at at,'spell'::text src,(z.receipt->>'team_points')::int n
   FROM terrace_tap_qa.spell_damage_receipt z JOIN farm_v2_terrace.tian_gong_usage u USING(actor_id,request_id)
   WHERE z.week_key=p_week AND z.receipt->>'status'='ok'
   UNION ALL
   SELECT e.team_id,e.actor_id,(e.receipt->'obstacle_effect'->>'layer')::int,e.occurred_at,'event',
     (e.receipt->'obstacle_effect'->>'team_points')::int
   FROM farm_v2_terrace.event_interactions e WHERE e.week_key=p_week AND e.receipt->'obstacle_effect'->>'status'='ok'
  ), actual AS (
   SELECT h.team_id,h.actor_id,h.layer::int,h.occurred_at at,h.source src,sum((h.receipt->>'dealt')::int) n
   FROM terrace_spirit_qa.hit h WHERE h.week_key=p_week AND h.source IN('spell','event')
   GROUP BY h.team_id,h.actor_id,h.layer,h.occurred_at,h.source
  ), expected AS (SELECT team_id,actor_id,layer,at,src,sum(n) n FROM receipts GROUP BY team_id,actor_id,layer,at,src)
  SELECT FROM actual a FULL JOIN expected e USING(team_id,actor_id,layer,at,src) WHERE a.n IS DISTINCT FROM e.n
 ) THEN RETURN jsonb_build_object('status','basis_incomplete'); END IF;
 PERFORM farm_v2_terrace.law_advance_week_at(p_week,p_at);

 WITH credits AS (
   SELECT team_id,sum((receipt->>'dealt')::int) score,max(occurred_at) attained_at
   FROM terrace_spirit_qa.hit WHERE week_key=p_week AND occurred_at>=starts AND occurred_at<cutoff AND occurred_at<=p_at
   GROUP BY team_id
 ), membership AS (
   SELECT m.* FROM farm_v2_terrace.members m WHERE m.week_key=p_week AND m.joined_at<cutoff AND m.joined_at<=p_at
 ), mine_lookup AS (
   SELECT actor_id,jsonb_agg(team_id ORDER BY team_id) team_ids FROM membership GROUP BY actor_id
 ), team_data AS (
   SELECT w.team_id,p.name,p.badge,(SELECT count(*) FROM membership m WHERE m.team_id=w.team_id AND m.active) member_count,
     coalesce(course.score,0) score,course.attained_at
   FROM farm_v2_terrace.week_runs w LEFT JOIN farm_v2_terrace.hud_team_fixture_profiles p USING(team_id,week_key)
   LEFT JOIN credits course USING(team_id) WHERE w.week_key=p_week AND w.sealed
 ), team_place AS (
   SELECT rank() OVER(ORDER BY score DESC,attained_at ASC NULLS LAST) place,t.* FROM team_data t
 ), team_ranks AS (
   SELECT t.*,NULL::text reward,
    CASE WHEN t.place<=10 THEN score>=CASE WHEN t.place=1 THEN 90000 WHEN t.place=2 THEN 85000 WHEN t.place<=5 THEN 80000 ELSE 70000 END END test_threshold_met
   FROM team_place t
 ), individual_data AS (
   SELECT l.actor_id AS player_id,profile.nickname,profile.avatar_key,(scores.v->>'total')::int score,
     (scores.v->>'settled')::int settled_marks,(scores.v->>'today')::int today_marks,
     (scores.v->>'attained_at')::timestamptz attained_at,jsonb_array_length(l.team_ids) team_count
   FROM mine_lookup l LEFT JOIN farm_v2_terrace.rank_actor_fixture_profiles profile USING(actor_id)
   CROSS JOIN LATERAL (SELECT farm_v2_terrace.law_mark_score_at(p_week,l.actor_id,p_at) v) scores
   WHERE (scores.v->>'total')::int>0
 ), individual_ranks AS (
   SELECT rank() OVER(ORDER BY score DESC,attained_at ASC NULLS LAST) place,t.*,NULL::text reward FROM individual_data t
 )
 SELECT jsonb_build_object('status','ok','mode','spirit_effective_damage_test','team',coalesce((SELECT jsonb_agg(t ORDER BY place,team_id) FROM team_ranks t),'[]'::jsonb),
 'personal',coalesce((SELECT jsonb_agg(t ORDER BY place,player_id) FROM individual_ranks t),'[]'::jsonb),
 'own_team_ids',coalesce((SELECT jsonb_object_agg(actor_id,team_ids) FROM mine_lookup),'{}'::jsonb),
 'pending_events',(SELECT count(*) FROM farm_v2_terrace.event_interactions e WHERE e.week_key=p_week
    AND e.occurred_at>=starts AND e.occurred_at<cutoff AND e.occurred_at<=p_at AND e.receipt->>'status'='pending'
    AND NOT e.receipt ? 'obstacle_effect')) INTO out;
 RETURN out;
END $$;

CREATE FUNCTION terrace_tap_qa.protect_team_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.frozen_basis->>'mode'='spirit_effective_damage_test' THEN RAISE EXCEPTION 'TERRACE_TEAM_FROZEN'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER spirit_team_snapshot_immutable BEFORE UPDATE OR DELETE ON farm_v2_terrace.rank_week_snapshots
 FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.protect_team_snapshot();

DO $patch$
DECLARE sql text; mark text;
BEGIN
 SELECT pg_get_functiondef('farm_v2_terrace.terrace_rank_basis_at(date,timestamptz)'::regprocedure) INTO sql;
 mark:=$p$ start_at:=(p_week+time '08:00') AT TIME ZONE 'Asia/Taipei';$p$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TEAM_RANK_BASIS_ANCHOR'; END IF;
 EXECUTE replace(sql,mark,$p$ IF terrace_tap_qa.spirit_team_week(p_week) THEN RETURN terrace_tap_qa.team_spirit_basis_at(p_week,p_at); END IF;
 $p$||mark);
 SELECT pg_get_functiondef('farm_v2_terrace.terrace_rank_read_at(uuid,text,date,timestamptz)'::regprocedure) INTO sql;
 mark:='''mode'',''confirmed_base_only''';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TEAM_RANK_READ_ANCHOR'; END IF;
 EXECUTE replace(sql,mark,$p$'mode',CASE WHEN p_board='team' THEN coalesce(basis->>'mode','confirmed_base_only') ELSE 'confirmed_base_only' END$p$);
 SELECT pg_get_functiondef('farm_v2_terrace.terrace_rank_settle_at(date,timestamptz)'::regprocedure) INTO sql;
 mark:=$p$   basis:=farm_v2_terrace.terrace_rank_basis_at(p_week,cutoff);$p$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TEAM_RANK_SETTLE_ANCHOR'; END IF;
 sql:=replace(sql,mark,$p$
   IF terrace_tap_qa.spirit_team_week(p_week) THEN
    -- Match writer lock order: team first, then the existing week lock.
    PERFORM FROM farm_v2_terrace.week_runs WHERE week_key=p_week AND sealed ORDER BY team_id FOR UPDATE;
    PERFORM pg_advisory_xact_lock(hashtextextended('terrace_break/week/'||((p_week-date '2000-01-01')::text),0));
   END IF;
 $p$||mark);
 mark:='''mode'',''confirmed_base_only''';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TEAM_RANK_SETTLE_MODE'; END IF;
 EXECUTE replace(sql,mark,$p$'mode',coalesce(basis->>'mode','confirmed_base_only')$p$);

 SELECT pg_get_functiondef('terrace_rank_break_qa.protect_hit()'::regprocedure) INTO sql;
 mark:=' RETURN NEW;';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TEAM_RANK_HIT_ANCHOR'; END IF;
 EXECUTE replace(sql,mark,$p$
 IF EXISTS(SELECT FROM farm_v2_terrace.rank_week_snapshots WHERE week_key=NEW.week_key
   AND frozen_basis->>'mode'='spirit_effective_damage_test')
 THEN RAISE EXCEPTION 'TERRACE_TEAM_FROZEN'; END IF;
 $p$||mark);
 SELECT pg_get_functiondef('farm_v2_terrace.hit_at(uuid,uuid,uuid,int,int,timestamptz)'::regprocedure) INTO sql;
 mark:=$p$ IF p_layer < 13 THEN
   SELECT * INTO tile FROM farm_v2_terrace.obstacles$p$;
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TEAM_RANK_NATIVE_HIT_ANCHOR'; END IF;
 EXECUTE replace(sql,mark,$p$ IF p_layer<13 AND EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE (team_id,week_key)=(p_team,week_id))
 THEN RETURN jsonb_build_object('status','spirit_board_requires_authoritative_hit'); END IF;
 $p$||mark);
END $patch$;
REVOKE ALL ON FUNCTION terrace_tap_qa.spirit_team_week(date),terrace_tap_qa.team_spirit_basis_at(date,timestamptz),
 terrace_tap_qa.protect_team_snapshot() FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
COMMIT;
