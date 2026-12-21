const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
const read=p=>fs.readFileSync(p,'utf8');
(async()=>{const d=new PGlite();try{
 await d.exec('create role anon;create role authenticated;create role farm_v2_runtime;create role service_role;'+
 read('lib/db/migrations/0001_farm_v2_authority_reconciliation.sql')+
 ['grid-read','team-seats','live-counters','private-tap-lock','mutation-receipts','personal-score-receipts','clock-safe-tap'].map(n=>read('deploy/farm-v2-api/migrations/terrace-'+n+'-v1-up.sql')).join('\n')+
 read('docs/sql/candidates/terrace-native-primary-power-handoff.candidate.sql'));
 await d.exec(`
 DO $setup$
 DECLARE a uuid:='a1111111-1111-4111-8111-111111111111'; t uuid:='a2222222-2222-4222-8222-222222222222';
 w date; paused boolean;
 BEGIN
 SELECT week,weekly_closed INTO w,paused FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 IF paused THEN RAISE EXCEPTION 'outside proof time'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w); INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at) VALUES(w,t,1,a,1,clock_timestamp());
 INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) VALUES(w,t,1);
 INSERT INTO farm_v2_terrace.live_tiles_v1 SELECT w,t,1,16,i,'soil',120 FROM generate_series(0,15) i;
 INSERT INTO farm_v2_terrace.live_tile_geometry_v1 SELECT w,t,1,i,i/4,i%4,i=0 FROM generate_series(0,15) i;
 INSERT INTO public.farm_v2_authorization_attempt(id,user_id,request_id,action,state)
 VALUES('a3333333-3333-4333-8333-333333333333',a::text,'bridge-proof','POST:/farm/v2/terrace/grid/tap','OPEN');
 END $setup$;
 `);
 await assert.rejects(d.exec(`
 BEGIN;
 DO $proof$
 DECLARE a uuid:='a1111111-1111-4111-8111-111111111111'; t uuid:='a2222222-2222-4222-8222-222222222222';
 o uuid:='a3333333-3333-4333-8333-333333333333'; w date; s jsonb; atime timestamptz;
 BEGIN
 SELECT week INTO w FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 s:=farm_v2_terrace.begin_clock_safe_tap_v1(a,'bridge-proof',t,w,1::smallint,0::smallint,false);
 IF s->>'status'<>'ok' THEN RAISE EXCEPTION 'actual native begin failed %',s; END IF;
 atime:=(s->>'authorityAt')::timestamptz;
 BEGIN
  PERFORM farm_v2_terrace.stage_primary_power_v1(a,'wrong',o,t,w,1::smallint,0::smallint,atime,115::smallint);
  RAISE EXCEPTION 'wrong attempt accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_POWER_ATTEMPT_UNVERIFIED' THEN RAISE; END IF; END;
 PERFORM farm_v2_terrace.stage_primary_power_v1(a,'bridge-proof',o,t,w,1::smallint,0::smallint,atime,115::smallint);
 IF farm_v2_terrace.read_primary_power_v1(a,'bridge-proof',t,w,1::smallint,0::smallint,atime) IS DISTINCT FROM 115::smallint
 OR farm_v2_terrace.read_primary_power_v1(a,'bridge-proof',t,w,1::smallint,1::smallint,atime) IS NOT NULL
 OR farm_v2_terrace.read_primary_power_v1(a,'bridge-proof',t,w,1::smallint,0::smallint,atime+interval '1 millisecond') IS NOT NULL
 THEN RAISE EXCEPTION 'bound handoff leaked or failed'; END IF;
 END $proof$;
 COMMIT;
 `),e=>e.code==='23503');
 const check=await d.query("select (select count(*) from farm_v2_terrace.primary_power_handoff_v1)::int staged,has_table_privilege('farm_v2_runtime','farm_v2_terrace.primary_power_handoff_v1','INSERT') allowed");
 assert.deepEqual(check.rows,[{staged:0,allowed:false}]);
 console.log('NATIVE_PRIMARY_POWER_HANDOFF_SCOPE_ROLLBACK_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
