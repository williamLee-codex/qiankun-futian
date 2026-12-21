const fs=require('node:fs'), assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
const p='deploy/farm-v2-api/migrations/';
(async()=>{const db=new PGlite();try{
 const names=['grid-read','team-seats','live-counters','private-tap-lock','mutation-receipts','personal-score-receipts','clock-safe-tap','private-primary-tap'];
 const read=n=>fs.readFileSync(p+'terrace-'+n+'-v1-up.sql','utf8');
 const adapted=read('private-primary-tap');
 assert.match(adapted,/effect->'event' IS DISTINCT FROM 'null'::jsonb/);
 assert.match(adapted,/'event',NULL/);
 assert.doesNotMatch(adapted,/native_event_interactions|credit_native_event|native_daily_event_ticket|commit_native_event_interaction/);
 await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE ROLE farm_v2_runtime;'+names.map(read).join('\n'));
 await db.exec(`
 DO $delta$
 DECLARE a uuid:='a1111111-1111-4111-8111-111111111111'; t uuid:='a2222222-2222-4222-8222-222222222222';
 w date; paused boolean; r jsonb;
 BEGIN
  SELECT week,weekly_closed INTO w,paused FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
  IF paused THEN RAISE EXCEPTION 'proof must run outside weekly closure'; END IF;
  INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
  INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
  INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
   VALUES(w,t,1,a,1,clock_timestamp());
  INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) VALUES(w,t,1);
  INSERT INTO farm_v2_terrace.live_tiles_v1 SELECT w,t,1,16,i,'soil',120 FROM generate_series(0,15) i;
  INSERT INTO farm_v2_terrace.live_tile_geometry_v1 SELECT w,t,1,i,i/4,i%4,i=0 FROM generate_series(0,15) i;
  r:=farm_v2_terrace.commit_private_primary_tap_v1(a,'new-tap',t,w,1::smallint,0::smallint,false);
  IF r->>'status' IS DISTINCT FROM 'unconfirmed'
   OR EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1 WHERE barrier<>120)
   OR EXISTS(SELECT FROM farm_v2_terrace.live_seat_day_v1)
   OR EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1)
   OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)','EXECUTE')
  THEN RAISE EXCEPTION 'missing effects resolver did not fail closed: %',r; END IF;
 END $delta$;
 `);
 // Disposable negative-only stub, deliberately invalid, never reaches any chest table read/award.
 // The table is only a registry prerequisite for invoking the resolver under test.
 await db.exec(`
 CREATE SCHEMA terrace_chest;
 CREATE TABLE terrace_chest.native_tap_links_v1(negative_probe_only boolean);
 CREATE FUNCTION farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamptz)
 RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog AS
 $bad$ SELECT '{"eventSettled":true,"event":{"tier":1}}'::jsonb $bad$;
 REVOKE ALL ON FUNCTION farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
 `);
 await assert.rejects(db.exec(`
 SELECT farm_v2_terrace.commit_private_primary_tap_v1(s.occupant_id,'event-object',s.team_id,s.week,1::smallint,0::smallint,false)
 FROM farm_v2_terrace.team_seats_v1 s WHERE s.occupant_id IS NOT NULL
 `),/TERRACE_PRIMARY_EVENT_MUST_BE_SEPARATE/);
 const residue=await db.query("select (select count(*) from farm_v2_terrace.live_seat_day_v1)::int quota,(select count(*) from farm_v2_terrace.mutation_receipts_v1)::int receipts,(select count(*) from farm_v2_terrace.live_tiles_v1 where barrier<>120)::int damage");
 assert.deepEqual(residue.rows,[{quota:0,receipts:0,damage:0}]);
 console.log('PRIVATE_PRIMARY_TAP_EVENT_SEPARATION_OK');
 }finally{await db.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
