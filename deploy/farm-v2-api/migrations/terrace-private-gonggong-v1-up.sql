-- Native owner-only Gonggong writer. No activation, mount, or initializer.
-- Dependencies: team/seat clock, tile geometry, mutation and score receipts.
BEGIN;
CREATE TABLE farm_v2_terrace.live_gonggong_v1 (
 week date NOT NULL, team_id uuid NOT NULL, is_open boolean NOT NULL,
 committed_strikes bigint NOT NULL CHECK(committed_strikes>=0),
 PRIMARY KEY(week,team_id), FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.live_gonggong_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.live_gonggong_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_private_gonggong_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $hit$
DECLARE
 use_seat_marks boolean;
 c record; s farm_v2_terrace.team_seats_v1%ROWTYPE;
 atime timestamptz; stone_open boolean; strikes_before bigint; used_marks integer; base integer; marks integer; points integer;
 proof jsonb; receipt jsonb; o oid; resolver regprocedure;
BEGIN
 -- Same order as ordinary taps: request -> team -> actor/week -> seat/day
 -- -> all terrain -> mountain. A received retry never needs a fresh draw.
 receipt:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,13,'gonggong','{}');
 IF receipt IS NOT NULL THEN RETURN receipt; END IF;
 PERFORM 1 FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-score-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 IF c.week<>p_week OR c.weekly_closed THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO s FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) FOR UPDATE;
 IF NOT FOUND OR s.seated_at>atime THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT mark_taps INTO used_marks FROM farm_v2_terrace.live_seat_day_v1
 WHERE (week,team_id,seat_no,day)=(p_week,p_team,s.seat_no,c.day) FOR UPDATE;
 used_marks:=coalesce(used_marks,0);

 PERFORM 1 FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no FOR UPDATE;
 PERFORM 1 FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no,slot FOR UPDATE;
 PERFORM 1 FROM farm_v2_terrace.live_tile_geometry_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no,slot FOR UPDATE;
 IF (SELECT count(*) FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(p_week,p_team))<>12 OR EXISTS(
  SELECT 1 FROM farm_v2_terrace.live_layers_v1 l
  LEFT JOIN farm_v2_terrace.live_tiles_v1 t USING(week,team_id,layer_no)
  LEFT JOIN farm_v2_terrace.live_tile_geometry_v1 g USING(week,team_id,layer_no,slot)
  WHERE (l.week,l.team_id)=(p_week,p_team)
  GROUP BY l.layer_no,l.slot_count HAVING count(t.slot)<>l.slot_count OR count(g.slot)<>l.slot_count
 ) THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND barrier>0)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT is_open,committed_strikes INTO stone_open,strikes_before FROM farm_v2_terrace.live_gonggong_v1
 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF NOT stone_open THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF used_marks>=3 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;

 -- No empty/no-drop fallback. The reviewed owner-side authority must resolve
 -- actor-bound power, effects (only primary damage in v1), and atomically
 -- settle the real natural treasure draw and any award. This migration does
 -- NOT install it. A fixture may implement that contract only in isolation.
 resolver:=to_regprocedure('farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamp with time zone)');
 SELECT relowner INTO o FROM pg_class WHERE oid='farm_v2_terrace.live_gonggong_v1'::regclass;
 IF resolver IS NULL OR to_regclass('terrace_chest.native_tap_links_v1') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=resolver AND proowner=o
    AND prokind='f' AND NOT prosecdef AND prorettype='jsonb'::regtype)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 EXECUTE 'SELECT farm_v2_terrace.resolve_gonggong_commit_authority_v1($1,$2,$3,$4,$5)'
  INTO proof USING p_actor,p_key,p_team,p_week,atime;
 IF jsonb_typeof(proof) IS DISTINCT FROM 'object' OR proof->'treasureSettled' IS DISTINCT FROM 'true'::jsonb
 OR NOT EXISTS(SELECT FROM terrace_chest.native_tap_links_v1 l
  JOIN farm_v2_terrace_sealed_private.awards a ON (a.owner_id,a.id)=(l.actor_id,l.award_id)
  WHERE (l.actor_id,l.request_key)=(p_actor,p_key) AND a.source_kind='tap' AND a.ordinal=1)
 OR proof->'primaryOnly' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(proof->'baseStrike') IS DISTINCT FROM 'number'
 OR jsonb_typeof(proof->'marks') IS DISTINCT FROM 'number'
 OR proof->>'baseStrike' !~ '^[0-9]{2,3}$' OR proof->>'marks' !~ '^[1-5]$'
 THEN RAISE EXCEPTION 'GONGGONG_AUTHORITY_UNCONFIRMED'; END IF;
 base:=(proof->>'baseStrike')::int;
 marks:=(proof->>'marks')::int;
 IF base NOT BETWEEN 30 AND 157 THEN RAISE EXCEPTION 'GONGGONG_AUTHORITY_UNCONFIRMED'; END IF;

 -- The shared score helper takes a finite-grid cap. Gonggong is unbreakable,
 -- so pass base as the cap and count the full effective natural base strike.
 points:=farm_v2_terrace.reserve_personal_score_v1(p_actor,p_key,p_team,p_week,13::smallint,atime,'mark',base,base);
 IF points>0 THEN
  INSERT INTO farm_v2_terrace.break_score_occurrence_v1(actor_id,request_key,occurred_at) VALUES(p_actor,p_key,atime);
 END IF;
 UPDATE farm_v2_terrace.live_gonggong_v1 SET committed_strikes=strikes_before+1
 WHERE (week,team_id)=(p_week,p_team) AND is_open AND committed_strikes=strikes_before;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_LIFECYCLE_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.live_seat_day_v1 AS q (week,team_id,seat_no,day,mark_taps)
 VALUES(p_week,p_team,s.seat_no,c.day,1)
 ON CONFLICT(week,team_id,seat_no,day) DO UPDATE SET mark_taps=q.mark_taps+1
 WHERE q.mark_taps=used_marks;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_QUOTA_CHANGED'; END IF;
 use_seat_marks:=to_regprocedure('farm_v2_terrace.record_native_seat_marks_v1(uuid,text,timestamp with time zone)') IS NOT NULL;
 INSERT INTO farm_v2_terrace.live_actor_team_scores_v1 AS a (week,team_id,actor_id,marks,effective_base_breaks)
 VALUES(p_week,p_team,p_actor,CASE WHEN use_seat_marks THEN 0 ELSE marks END,points)
 ON CONFLICT(week,team_id,actor_id) DO UPDATE
 SET marks=a.marks+excluded.marks,effective_base_breaks=a.effective_base_breaks+excluded.effective_base_breaks;
 receipt:=jsonb_build_object('status','ok','damage',base,'marks',marks);
 receipt:=farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,13,'gonggong','{}',receipt);
 IF use_seat_marks AND marks>0 THEN
  PERFORM farm_v2_terrace.record_native_seat_marks_v1(p_actor,p_key,atime);
 END IF;
 RETURN receipt;
END $hit$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_private_gonggong_v1(uuid,text,uuid,date)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;
