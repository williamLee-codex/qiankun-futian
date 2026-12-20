-- 共工神石 commit contract, isolated twin of
SET search_path=farm_v2_terrace,public;
-- docs/sql/candidates/0002_farm_v2_terrace_gonggong_commit.candidate.sql.
-- Same body; only the guard differs so it can never run on a shared database.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.gonggong_commits') IS NOT NULL
 THEN RAISE EXCEPTION 'GONGGONG_SYNTHETIC_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.gonggong_barrier(
  team_id uuid NOT NULL, week_key date NOT NULL, barrier integer NOT NULL CHECK(barrier>=0),
  PRIMARY KEY(team_id,week_key));
CREATE TABLE farm_v2_terrace.gonggong_commits(
  actor_id uuid NOT NULL, request_id uuid NOT NULL, team_id uuid NOT NULL, week_key date NOT NULL,
  damage integer NOT NULL CHECK(damage>=0), marks integer NOT NULL CHECK(marks>=0),
  barrier_left integer NOT NULL CHECK(barrier_left>=0), committed_at timestamptz NOT NULL CHECK(isfinite(committed_at)),
  receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'), PRIMARY KEY(actor_id,request_id));
ALTER TABLE farm_v2_terrace.gonggong_barrier ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.gonggong_commits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.gonggong_barrier,farm_v2_terrace.gonggong_commits FROM PUBLIC;
CREATE FUNCTION farm_v2_terrace.gonggong_commit_at(
  p_team uuid,p_actor uuid,p_request uuid,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 c record; run farm_v2_terrace.week_runs%ROWTYPE; prior farm_v2_terrace.gonggong_commits%ROWTYPE;
 used integer; seat smallint; authority jsonb; damage integer; marks integer; left_barrier integer; answer jsonb;
BEGIN
 IF p_team IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 IF to_regprocedure('farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamp with time zone)') IS NULL
 THEN RETURN jsonb_build_object('status','authority_unavailable'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF c.week_key<>p_week THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO run FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week
   AND actor_id=p_actor AND active AND joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO prior FROM farm_v2_terrace.gonggong_commits WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
   IF prior.team_id=p_team AND prior.week_key=p_week THEN RETURN prior.receipt; END IF;
   RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF run.layer<13 THEN RETURN jsonb_build_object('status','not_open'); END IF;
 SELECT seat_no INTO seat FROM farm_v2_terrace.law_seats
  WHERE team_id=p_team AND week_key=p_week AND occupant=p_actor AND occupied_at<=p_at;
 IF seat IS NULL THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT count(*) INTO used FROM farm_v2_terrace.hit_log
  WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND day_key=c.day_key;
 IF used>=3 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
 authority:=farm_v2_terrace.resolve_gonggong_commit_authority_v1(p_actor,p_request::text,p_team,p_week,p_at);
 IF authority IS NULL OR jsonb_typeof(authority)<>'object'
 OR (authority->>'primaryOnly') IS DISTINCT FROM 'true'
 OR (authority->>'treasureSettled') IS DISTINCT FROM 'true'
 THEN RETURN jsonb_build_object('status','authority_unavailable'); END IF;
 damage:=(authority->>'baseStrike')::integer; marks:=(authority->>'marks')::integer;
 IF damage IS NULL OR damage<=0 OR marks IS NULL OR marks<0
 THEN RETURN jsonb_build_object('status','authority_unavailable'); END IF;
 INSERT INTO farm_v2_terrace.gonggong_barrier(team_id,week_key,barrier)
 VALUES(p_team,p_week,142860) ON CONFLICT(team_id,week_key) DO NOTHING;
 SELECT barrier INTO left_barrier FROM farm_v2_terrace.gonggong_barrier
  WHERE team_id=p_team AND week_key=p_week FOR UPDATE;
 left_barrier:=greatest(0,left_barrier-damage);
 UPDATE farm_v2_terrace.gonggong_barrier SET barrier=left_barrier WHERE team_id=p_team AND week_key=p_week;
 answer:=jsonb_build_object('status','ok','damage',damage,'marks',marks,'barrier_left',left_barrier,
   'barrier_broken',left_barrier=0,'day_key',c.day_key,'week_key',c.week_key,
   'power',nullif(authority->>'power','')::int,'qualified_taps',nullif(authority->>'qualified_taps','')::int);
 INSERT INTO farm_v2_terrace.gonggong_commits(actor_id,request_id,team_id,week_key,damage,marks,barrier_left,committed_at,receipt)
 VALUES(p_actor,p_request,p_team,p_week,damage,marks,left_barrier,p_at,answer);
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.gonggong_commit_at(uuid,uuid,uuid,date,timestamp with time zone) FROM PUBLIC;

CREATE FUNCTION pg_temp.expect(p_ok boolean,p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'GONGGONG_PROOF_FAILED: %',p_label; END IF; END $$;
DO $cases$
DECLARE
 t uuid:='63000000-0000-4000-8000-000000000001'; a uuid:='63000000-0000-4000-8000-000000000002';
 t2 uuid:='63000000-0000-4000-8000-000000000003'; a2 uuid:='63000000-0000-4000-8000-000000000004';
 t3 uuid:='63000000-0000-4000-8000-000000000005'; a3 uuid:='63000000-0000-4000-8000-000000000006';
 t4 uuid:='63000000-0000-4000-8000-000000000007'; a4 uuid:='63000000-0000-4000-8000-000000000008';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 09:00+08'; r jsonb; again jsonb; before integer;
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
 SELECT x,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,
        CASE WHEN x IN (t,t4) THEN 13 ELSE 1 END,
        CASE WHEN x IN (t,t4) THEN 735 ELSE 0 END
 FROM unnest(ARRAY[t,t2,t3,t4]) x;
 INSERT INTO obstacles(team_id,week_key,layer,slot,material)
 SELECT x,w,1,1,'soil' FROM unnest(ARRAY[t,t2,t3,t4]) x;
 PERFORM law_join_at(t,a,at1);
 PERFORM law_join_at(t2,a2,at1);
 PERFORM law_join_at(t3,a3,at1);
 PERFORM law_join_at(t4,a4,at1);
 INSERT INTO gonggong_barrier VALUES(t,w,300),(t2,w,300),(t3,w,300);

 -- 1. No provider, no commit.
 PERFORM pg_temp.expect(gonggong_commit_at(t,a,gen_random_uuid(),w,at1)->>'status'='authority_unavailable','closed without provider');

 CREATE FUNCTION farm_v2_terrace.resolve_gonggong_commit_authority_v1(
   p_actor uuid,p_key text,p_team uuid,p_week date,p_at timestamptz) RETURNS jsonb
 LANGUAGE sql IMMUTABLE SET search_path='' AS $$
   SELECT jsonb_build_object('baseStrike',136,'marks',2,
     'primaryOnly',p_key<>'partial','treasureSettled',p_key<>'unsettled') $$;

 -- 2. A full clear settles once and lowers the barrier once.
 r:=gonggong_commit_at(t,a,'63000000-0000-4000-8000-000000000101'::uuid,w,at1);
 PERFORM pg_temp.expect(r->>'status'='ok','commit ok');
 PERFORM pg_temp.expect((r->>'barrier_left')::int=164,'barrier lowered');
 again:=gonggong_commit_at(t,a,'63000000-0000-4000-8000-000000000101'::uuid,w,at1);
 PERFORM pg_temp.expect(again=r,'replay returns the first receipt');
 PERFORM pg_temp.expect((SELECT barrier FROM gonggong_barrier WHERE team_id=t)=164,'replay lowers nothing');
 PERFORM pg_temp.expect((SELECT count(*) FROM gonggong_commits)=1,'one commit row');

 -- 3. The stone is closed before the twelfth layer falls.
 PERFORM pg_temp.expect(gonggong_commit_at(t2,a2,gen_random_uuid(),w,at1)->>'status'='not_open','closed before layer 13');

 -- 4. A team with no sealed week cannot commit and writes nothing.
 PERFORM pg_temp.expect(gonggong_commit_at('63000000-0000-4000-8000-0000000000ff'::uuid,a4,gen_random_uuid(),w,at1)->>'status'='closed','unknown team refused');
 PERFORM pg_temp.expect((SELECT count(*) FROM gonggong_commits)=1,'refusal writes nothing');

 -- 5. Three qualified taps already spent closes the stone for the day.
 PERFORM hit_at(t,a,gen_random_uuid(),13,1,at1);
 PERFORM hit_at(t,a,gen_random_uuid(),13,1,at1);
 PERFORM hit_at(t,a,gen_random_uuid(),13,1,at1);
 PERFORM pg_temp.expect(gonggong_commit_at(t,a,gen_random_uuid(),w,at1)->>'status'='daily_limit','daily limit respected');

 -- 6. An aborted commit leaves the barrier untouched.
 before:=(SELECT barrier FROM gonggong_barrier WHERE team_id=t3);
 BEGIN
   PERFORM gonggong_commit_at(t3,a3,'63000000-0000-4000-8000-000000000301'::uuid,w,at1);
   RAISE EXCEPTION 'ROLLBACK_ME';
 EXCEPTION WHEN raise_exception THEN NULL; END;
 PERFORM pg_temp.expect((SELECT barrier FROM gonggong_barrier WHERE team_id=t3)=before,'aborted commit wrote nothing');
END $cases$;
COMMIT;
SELECT 'TERRACE_GONGGONG_CONTRACT_OK' AS result;
