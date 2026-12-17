import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const { TERRACE_PG16_PSQL, TERRACE_PG16_PORT, PGPASSWORD } = process.env;
assert(process.env.TERRACE_ATOMIC_FIXTURE === "disposable-loopback" &&
  /^\d{4,5}$/.test(TERRACE_PG16_PORT ?? "") && PGPASSWORD);
const opts = ["-X","-qAt","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p",TERRACE_PG16_PORT,
  "-U","postgres","-d","farm_terrace_atomic_fixture"];
const env = { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, PGPASSWORD, PGCONNECT_TIMEOUT: "3" };
const run = (sql) => execFileSync(TERRACE_PG16_PSQL,[...opts,"-c",sql],{env,encoding:"utf8",timeout:6000}).trim();
assert.equal(run("select host(inet_server_addr())||':'||current_database()||':'||(current_setting('server_version_num')::int/10000)"),
  "127.0.0.1:farm_terrace_atomic_fixture:16");

function session(name) {
  const proc=spawn(TERRACE_PG16_PSQL,opts,{env:{...env,PGAPPNAME:name}});
  const rl=createInterface({input:proc.stdout});
  let current, seq=0, err="";
  rl.on("line",line=>{
    if(!current) return;
    if(line===current.marker) { const p=current; current=undefined; p.resolve(p.lines.join("\n")); }
    else current.lines.push(line);
  });
  proc.stderr.on("data",buf=>{err+=buf;});
  proc.on("exit",code=>current?.reject(new Error("Fixture psql exited "+code+": "+err)));
  proc.on("error",e=>current?.reject(e));
  return {
    call(sql) {
      assert(!current);
      return new Promise((resolve,reject)=>{
        const marker="__TERRACE_COMMAND_"+ ++seq +"__";
        current={resolve,reject,marker,lines:[]};
        proc.stdin.write(sql+"\n\\echo "+marker+"\n");
      });
    },
    close(){proc.stdin.end();proc.kill();}
  };
}
const a=session("terrace_atomic_fixture_a"), b=session("terrace_atomic_fixture_b");
async function observeWait() {
  for(let i=0;i<25;i++){
    const status=run("select coalesce(wait_event,'') from pg_stat_activity where application_name='terrace_atomic_fixture_b' and wait_event_type='Lock'");
    if(status) return status;
    await delay(50);
  }
  throw new Error("Fixture never observed second connection waiting");
}
const actor="10000000-0000-4000-8000-000000000001";
const team="20000000-0000-4000-8000-000000000001";
const nextTeam="20000000-0000-4000-8000-000000000002";
const week="2026-12-14";
const tap=(key,slot=0,t=team,w=week,fail=false)=>`select terrace_atomic_fixture.tap('${actor}','${key}','${t}','${w}',${slot}::smallint,${fail});`;
const state=()=>run(`select
  (select mark_taps from farm_v2_terrace.live_seat_day_v1 where team_id='${team}')||':'||
  (select barrier from farm_v2_terrace.live_tiles_v1 where slot=0 and team_id='${team}')||':'||
  (select barrier from farm_v2_terrace.live_tiles_v1 where slot=1 and team_id='${team}')||':'||
  (select count(*) from farm_v2_terrace.mutation_receipts_v1)||':'||
  (select count(*) from farm_v2_terrace.personal_score_receipts_v1)`);
const timeout=setTimeout(()=>{ console.error("TERRACE_ATOMIC_FIXTURE_TIMEOUT"); a.close();b.close();process.exit(1); },25000);
try{
 await a.call("BEGIN;");
 const first=JSON.parse(await a.call(tap("same")));
 assert.deepEqual(first,{slot:0,before:3,remaining:2,status:"ok"});
 const reattempt=b.call(tap("same"));
 assert.equal(await observeWait(),"advisory");
 await a.call("COMMIT;");
 assert.deepEqual(JSON.parse(await reattempt),first);
 assert.equal(state(),"1:2:1:1:1");

 await a.call(`DO $fixture$ BEGIN BEGIN
  PERFORM terrace_atomic_fixture.tap('${actor}','fail','${team}','${week}',0::smallint,true);
  RAISE EXCEPTION 'EXPECTED_SYNTHETIC_ROLLBACK';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'FIXTURE_FAILED_AFTER_RECEIPT' THEN RAISE; END IF;
 END; END $fixture$;`);
 assert.equal(state(),"1:2:1:1:1");

 await a.call("BEGIN;");
 assert.deepEqual(JSON.parse(await a.call(tap("other-a",1))),{slot:1,before:1,remaining:0,status:"ok"});
 const distinct=b.call(tap("other-b",1));
 assert.notEqual(await observeWait(),"advisory");
 await a.call("COMMIT;");
 assert.deepEqual(JSON.parse(await distinct),{status:"slot_not_strikeable"});
 assert.equal(state(),"2:2:0:2:2");

 await a.call(`BEGIN;
  SELECT count(*) FROM (SELECT 1 FROM farm_v2_terrace.team_weeks_v1 WHERE week='${week}' ORDER BY team_id FOR UPDATE) locked;
  UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=NULL,occupant_team_lane=NULL,seated_at=NULL,is_selected=false
  WHERE week='${week}' AND team_id='${team}';
  UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id='${actor}',occupant_team_lane=1,seated_at='2026-12-14 08:00+08',is_selected=true
  WHERE week='${week}' AND team_id='${nextTeam}';
 COMMIT;`);
 assert.deepEqual(JSON.parse(await b.call(tap("same"))),first);
 assert.deepEqual(JSON.parse(await b.call(tap("old-member"))),{status:"not_member"});
 assert.deepEqual(JSON.parse(await b.call(tap("old-week",0,nextTeam,"2026-12-07"))),{status:"stale_scope"});
 await a.call(`DO $fixture$ BEGIN BEGIN
  PERFORM terrace_atomic_fixture.tap('${actor}','same','${nextTeam}','${week}',0::smallint);
  RAISE EXCEPTION 'EXPECTED_SCOPE_MISMATCH';
 EXCEPTION WHEN invalid_parameter_value THEN
  IF SQLERRM<>'TERRACE_MUTATION_REQUEST_MISMATCH' THEN RAISE; END IF;
 END; END $fixture$;`);
 assert.equal(state(),"2:2:0:2:2");
 // Derive dates from the isolated database's clock, not the desktop locale.
 const clockTeam="20000000-0000-4000-8000-000000000003";
 const live=run("select week||':'||weekly_closed::text from farm_v2_terrace.live_clock_v1(clock_timestamp())");
 const [liveWeek,closed]=live.split(":");
 assert.match(liveWeek,/^\d{4}-\d{2}-\d{2}$/);
 if(closed==="false"){
   run(`INSERT INTO farm_v2_terrace.weeks_v1 VALUES('${liveWeek}') ON CONFLICT DO NOTHING;
     INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES('${liveWeek}','${clockTeam}');
     INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
     VALUES('${liveWeek}','${clockTeam}',1,'${actor}',2,clock_timestamp()-interval '1 hour');
     INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) VALUES('${liveWeek}','${clockTeam}',1);
     INSERT INTO farm_v2_terrace.live_tiles_v1 SELECT '${liveWeek}','${clockTeam}',1,16,i,'soil',120 FROM generate_series(0,15) i;
     INSERT INTO farm_v2_terrace.live_tile_geometry_v1 SELECT '${liveWeek}','${clockTeam}',1,i,i/4,i%4,i=0 FROM generate_series(0,15) i;`);
   const clockTap=`select farm_v2_terrace.begin_clock_safe_tap_v1('${actor}','clock-safe','${clockTeam}','${liveWeek}',1::smallint,0::smallint,false);`;
   await a.call(`BEGIN; SELECT team_id FROM farm_v2_terrace.team_weeks_v1 WHERE week='${liveWeek}' AND team_id='${clockTeam}' FOR UPDATE;`);
   const afterTeamWait=b.call(clockTap);
   assert.notEqual(await observeWait(),"advisory");
   const teamStillHeld=run("select floor(extract(epoch from clock_timestamp())*1000)::bigint");
   await delay(50);
   await a.call("COMMIT;");
   const stampedAfterTeam=JSON.parse(await afterTeamWait);
   assert.equal(stampedAfterTeam.status,"ok");
   assert(Date.parse(stampedAfterTeam.authorityAt)>Number(teamStillHeld));
   await a.call(`BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-score-v1:${actor}:${liveWeek}',0));`);
   const afterActorWait=b.call(clockTap);
   assert.equal(await observeWait(),"advisory");
   const actorStillHeld=run("select floor(extract(epoch from clock_timestamp())*1000)::bigint");
   await delay(50);
   await a.call("COMMIT;");
   const stampedAfterActor=JSON.parse(await afterActorWait);
   assert.equal(stampedAfterActor.status,"ok");
   assert(Date.parse(stampedAfterActor.authorityAt)>Number(actorStillHeld));
   assert.deepEqual(stampedAfterActor.receiptParameters,{slot:0,auto:false});
   console.log("TERRACE_CLOCK_SAMPLED_AFTER_BOTH_NATIVE_LOCKS_PASS");
 } else {
   console.log("TERRACE_CLOCK_NATIVE_LIVE_WAIT_SKIPPED_IN_WEEKLY_CLOSURE");
 }

 console.log("TERRACE_ATOMIC_TAP_TWO_CONNECTIONS_NATIVE_PASS");
} finally { clearTimeout(timeout); a.close(); b.close(); }