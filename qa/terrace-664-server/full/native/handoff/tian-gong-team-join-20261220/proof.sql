-- Disposable proof for 建隊加入. Synthetic identities only; every assertion
-- raises on failure so a partial run can never read as a pass.
BEGIN;
SET LOCAL farm_v2.terrace_isolated='synthetic-proof-only';

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'TERRACE_TEAM_JOIN_PROOF_FAILED: %', p_label; END IF;
END $$;

CREATE FUNCTION pg_temp.seat_of(p_team uuid, p_week date, p_actor uuid) RETURNS smallint
LANGUAGE sql STABLE AS $$
  SELECT seat_no FROM farm_v2_terrace.law_seats
   WHERE team_id=p_team AND week_key=p_week AND occupant=p_actor;
$$;

DO $fixture$
DECLARE
  t1 uuid:='11111111-1111-4111-8111-111111111111';
  t2 uuid:='22222222-2222-4222-8222-222222222222';
  t3 uuid:='33333333-3333-4333-8333-333333333333';
  t4 uuid:='44444444-4444-4444-8444-444444444444';
  t5 uuid:='55555555-5555-4555-8555-555555555555';
  w  date:='2026-12-14';
BEGIN
  -- Re-runnable on a disposable database: clear only this proof's own teams.
  DELETE FROM farm_v2_terrace.team_join_receipts;
  DELETE FROM farm_v2_terrace.law_fruit_departures WHERE team_id IN (t1,t2,t3,t4,t5);
  DELETE FROM farm_v2_terrace.law_mark_close WHERE team_id IN (t1,t2,t3,t4,t5);
  DELETE FROM farm_v2_terrace.law_seat_day WHERE team_id IN (t1,t2,t3,t4,t5);
  DELETE FROM farm_v2_terrace.law_seats WHERE team_id IN (t1,t2,t3,t4,t5);
  DELETE FROM farm_v2_terrace.law_clock WHERE team_id IN (t1,t2,t3,t4,t5);
  DELETE FROM farm_v2_terrace.members WHERE team_id IN (t1,t2,t3,t4,t5);
  DELETE FROM farm_v2_terrace.week_runs WHERE team_id IN (t1,t2,t3,t4,t5);
  INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
  VALUES (t1,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0),
         (t2,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0),
         (t3,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0),
         (t4,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0),
         (t5,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0);
END $fixture$;

DO $cases$
DECLARE
  t1 uuid:='11111111-1111-4111-8111-111111111111';
  t2 uuid:='22222222-2222-4222-8222-222222222222';
  t3 uuid:='33333333-3333-4333-8333-333333333333';
  t4 uuid:='44444444-4444-4444-8444-444444444444';
  t5 uuid:='55555555-5555-4555-8555-555555555555';
  tX uuid:='99999999-9999-4999-8999-999999999999';
  a  uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  b  uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  c  uuid:='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  f  uuid:='ffffffff-ffff-4fff-8fff-ffffffffffff';
  w  date:='2026-12-14';
  at timestamptz:='2026-12-15 12:00:00+08';
  r  jsonb;
  n  integer;
  s  smallint;
BEGIN
  -- 1. First join takes the lowest free general seat.
  r:=farm_v2_terrace.team_join_request_at(t1,a,'join-a-1',at);
  PERFORM pg_temp.expect(r->>'status'='ok','first join ok');
  PERFORM pg_temp.expect((r->>'seat')::smallint=7,'first seat is 7');
  PERFORM pg_temp.expect(r ? 'notice','receipt carries notice');

  -- 2. A resent command returns the same seat and writes nothing new.
  r:=farm_v2_terrace.team_join_request_at(t1,a,'join-a-1',at);
  PERFORM pg_temp.expect(r->>'status'='ok' AND (r->>'seat')::smallint=7,'replay returns same seat');
  SELECT count(*) INTO n FROM farm_v2_terrace.members WHERE team_id=t1 AND actor_id=a;
  PERFORM pg_temp.expect(n=1,'replay does not add a member');
  SELECT count(*) INTO n FROM farm_v2_terrace.team_join_receipts WHERE actor_id=a;
  PERFORM pg_temp.expect(n=1,'replay does not add a receipt');

  -- 3. The same request id may not be recycled for another team.
  r:=farm_v2_terrace.team_join_request_at(t2,a,'join-a-1',at);
  PERFORM pg_temp.expect(r->>'status'='unconfirmed','cross-team replay is refused');
  SELECT count(*) INTO n FROM farm_v2_terrace.members WHERE team_id=t2 AND actor_id=a;
  PERFORM pg_temp.expect(n=0,'cross-team replay joins nothing');
  PERFORM pg_temp.expect(pg_temp.seat_of(t1,w,a)=7,'cross-team replay keeps the first seat');

  -- 4. A second player takes the next seat.
  r:=farm_v2_terrace.team_join_request_at(t1,b,'join-b-1',at);
  PERFORM pg_temp.expect(r->>'status'='ok' AND (r->>'seat')::smallint=8,'second player seat 8');

  -- 5. A new request id for an existing membership is reported, not repeated.
  r:=farm_v2_terrace.team_join_request_at(t1,a,'join-a-2',at);
  PERFORM pg_temp.expect(r->>'status'='already_joined','second request id reports already_joined');
  PERFORM pg_temp.expect(r->'seat'='null'::jsonb,'already_joined carries no seat');

  -- 6. Three teams per player per week is the existing ceiling.
  PERFORM farm_v2_terrace.team_join_request_at(t2,c,'join-c-1',at);
  PERFORM farm_v2_terrace.team_join_request_at(t3,c,'join-c-2',at);
  PERFORM farm_v2_terrace.team_join_request_at(t4,c,'join-c-3',at);
  r:=farm_v2_terrace.team_join_request_at(t1,c,'join-c-4',at);
  PERFORM pg_temp.expect(r->>'status'='weekly_team_limit','fourth team refused');
  PERFORM pg_temp.expect(pg_temp.seat_of(t1,w,c) IS NULL,'refused player holds no seat in t1');

  -- 7. Unknown team and closed clock are reported without a receipt side effect.
  r:=farm_v2_terrace.team_join_request_at(tX,b,'join-b-unknown',at);
  PERFORM pg_temp.expect(r->>'status'='unknown_team_week','unknown team week');
  r:=farm_v2_terrace.team_join_request_at(t2,f,'join-f-closed','2026-12-14 06:00:00+08');
  PERFORM pg_temp.expect(r->>'status'='weekly_closed','closed clock refused');
  PERFORM pg_temp.expect(pg_temp.seat_of(t2,w,f) IS NULL,'closed clock joins nobody');

  -- 8. An invalid request id is rejected before any write.
  r:=farm_v2_terrace.team_join_request_at(t2,f,'bad id with spaces',at);
  PERFORM pg_temp.expect(r->>'status'='invalid_input','invalid request id');
  SELECT count(*) INTO n FROM farm_v2_terrace.team_join_receipts
   WHERE actor_id=f AND request_id='bad id with spaces';
  PERFORM pg_temp.expect(n=0,'invalid input writes no receipt');

  -- 9. A full team refuses the 51st member. t5 is a fresh team with one
  -- captain and 49 general seats taken.
  INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at)
  SELECT t5,w,('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,at
   FROM generate_series(1,49) g;
  INSERT INTO farm_v2_terrace.law_seats(team_id,week_key,seat_no,occupant,occupied_at)
  SELECT t5,w,7+g-1,('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,at
   FROM generate_series(1,49) g;
  INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at)
  VALUES (t5,w,'00000000-0000-4000-8000-000000000500',at);
  PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_terrace.members WHERE team_id=t5 AND active)=50,'t5 is full at 50');
  r:=farm_v2_terrace.team_join_request_at(t5,f,'join-f-full',at);
  PERFORM pg_temp.expect(r->>'status'='team_full','full team refused');
  PERFORM pg_temp.expect(pg_temp.seat_of(t5,w,f) IS NULL,'full team adds no seat');

  -- 10. general_seats_full is shadowed by team_full: 49 general seats plus the
  -- captain already reach the 50 member ceiling, so the earlier check answers.
  SELECT count(*) INTO n FROM farm_v2_terrace.law_seats
   WHERE team_id=t5 AND seat_no>6 AND occupant IS NOT NULL;
  PERFORM pg_temp.expect(n=49,'t5 general seats are 49 of 49');

  -- 11. An error inside the transaction leaves no membership, seat or receipt.
  CREATE OR REPLACE FUNCTION pg_temp.fail_members() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN IF NEW.actor_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid THEN
    RAISE EXCEPTION 'TERRACE_TEAM_JOIN_INDUCED_FAILURE'; END IF; RETURN NEW; END $$;
  CREATE TRIGGER fail_members BEFORE INSERT ON farm_v2_terrace.members
    FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_members();
  BEGIN
    r:=farm_v2_terrace.team_join_request_at(t3,'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid,'join-d-1',at);
    RAISE EXCEPTION 'TERRACE_TEAM_JOIN_PROOF_FAILED: induced failure did not raise';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'TERRACE_TEAM_JOIN_INDUCED_FAILURE' THEN RAISE; END IF;
  END;
  DROP TRIGGER fail_members ON farm_v2_terrace.members;
  SELECT count(*) INTO n FROM farm_v2_terrace.members
   WHERE actor_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid;
  PERFORM pg_temp.expect(n=0,'failed join leaves no member');
  SELECT count(*) INTO n FROM farm_v2_terrace.team_join_receipts
   WHERE actor_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid;
  PERFORM pg_temp.expect(n=0,'failed join leaves no receipt');

  -- 12. Replay is stable after the receipt exists: same answer, same seat.
  s:=pg_temp.seat_of(t1,w,b);
  r:=farm_v2_terrace.team_join_request_at(t1,b,'join-b-1',at);
  PERFORM pg_temp.expect((r->>'seat')::smallint=s,'replay after settle keeps seat');
END $cases$;
COMMIT;
SELECT 'TERRACE_TEAM_JOIN_PROOF_OK' AS result;
