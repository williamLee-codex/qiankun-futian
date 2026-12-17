import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {createInterface} from "node:readline";
import {setTimeout as delay} from "node:timers/promises";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
const {GONGGONG_PG16_PSQL:psql,GONGGONG_PG16_PORT:port}=process.env;
assert(process.env.GONGGONG_FIXTURE==="disposable-loopback"&&/^5\d{4}$/.test(port??"")&&psql);
const opts=["-X","-qAt","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p",port,
 "-U","postgres","-d","farm_gonggong_atomic_fixture"];
const env={PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,PGCONNECT_TIMEOUT:"3",PGPASSWORD:process.env.PGPASSWORD};
const run=(sql)=>execFileSync(psql,[...opts,"-f","-"],{env,input:sql,encoding:"utf8",timeout:10000}).trim();
assert.equal(run("select host(inet_server_addr())||':'||current_database()||':'||(current_setting('server_version_num')::int/10000)"),
 "127.0.0.1:farm_gonggong_atomic_fixture:16");
const file=(path)=>readFileSync(fileURLToPath(new URL(path,import.meta.url)),"utf8");
run("create role anon NOLOGIN; create role authenticated NOLOGIN; create role service_role NOLOGIN; create role farm_v2_runtime NOLOGIN;");
for(const migration of ["terrace-grid-read-v1","terrace-team-seats-v1","terrace-live-counters-v1","terrace-private-tap-lock-v1",
 "terrace-mutation-receipts-v1","terrace-personal-score-receipts-v1","terrace-break-week-snapshot-v1","terrace-seat-mark-law-v1","terrace-private-gonggong-v1"])
 run(file("../../deploy/farm-v2-api/migrations/"+migration+"-up.sql"));
run(file("../../lib/db/migrations/0002_farm_v2_game_baseline.sql"));
run("CREATE TABLE public.core_wallets(owner_id uuid PRIMARY KEY);");
run(file("../../deploy/farm-v2-api/migrations/terrace-native-chest-awards-v1-up.sql"));
run(`CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p_user_id text) RETURNS uuid
 LANGUAGE sql STABLE SET search_path=pg_catalog AS $fixture$
 SELECT user_id::uuid FROM public.farm_v2_player_state
 WHERE user_id=p_user_id AND current_database()='farm_gonggong_atomic_fixture' AND inet_server_addr()='127.0.0.1'::inet;
 $fixture$;
 REVOKE ALL ON FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) FROM PUBLIC;`);
run(file("../../deploy/farm-v2-api/migrations/terrace-native-chest-tap-source-v1-up.sql"));
const raw=file("../../artifacts/qiankun-farm/src/game/v2/terrace664/terrain-664-v1.json");
assert.equal(createHash("sha256").update(raw).digest("hex"),"7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a");
const layout=JSON.parse(raw).layers;
const actor="10000000-0000-4000-8000-000000000004",other="10000000-0000-4000-8000-000000000005",team="20000000-0000-4000-8000-000000000004";
const week=run("select week from farm_v2_terrace.live_clock_v1(clock_timestamp()) where not weekly_closed");
assert.match(week,/^\d{4}-\d\d-\d\d$/,"run outside weekly closure");
const scoped="'"+week+"','"+team+"'";
const terra=layout.flatMap(l=>l.tiles.map(m=>[l.layer,l.tiles.length,m.slot,m.kind,m.row,m.col,m.waterEdge]));
assert.equal(terra.length,664);
assert.equal(run(`select has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_private_gonggong_v1(uuid,text,uuid,date)','EXECUTE')`),"f");
run(`INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES('${actor}','{}','{}','{}','{}','{}');
 INSERT INTO public.core_wallets VALUES('${actor}');
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES('${week}');
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(${scoped});
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal,is_selected)
 VALUES(${scoped},1,'${actor}',1,clock_timestamp()-interval '1 minute','captain',1,true);
 INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) SELECT ${scoped},n FROM generate_series(1,12)n;
 INSERT INTO farm_v2_terrace.live_tiles_v1 VALUES ${terra.map(([layer,n,slot,kind])=>`(${scoped},${layer},${n},${slot},'${kind}',0)`).join(",")};
 INSERT INTO farm_v2_terrace.live_tile_geometry_v1 VALUES ${terra.map(([layer,n,slot,kind,row,col,water])=>`(${scoped},${layer},${slot},${row},${col},${water})`).join(",")};`);
const hit=(key,who=actor)=>`select farm_v2_terrace.commit_private_gonggong_v1('${who}','${key}','${team}','${week}');`;
assert.deepEqual(JSON.parse(run(hit("no-mountain"))),{status:"unconfirmed"});
run(`INSERT INTO farm_v2_terrace.live_gonggong_v1(week,team_id,is_open,committed_strikes) VALUES(${scoped},true,0);`);
assert.deepEqual(JSON.parse(run(hit("no-authority"))),{status:"unconfirmed"});
assert.equal(run("select count(*) from farm_v2_terrace.mutation_receipts_v1"),"0");
run(file("./fixture-authority.sql"));
assert.deepEqual(JSON.parse(run(hit("wrong-member",other))),{status:"unconfirmed"});
const priorWeek=run(`select '${week}'::date-7`);
run(`INSERT INTO farm_v2_terrace.weeks_v1 VALUES('${priorWeek}');
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES('${priorWeek}','${team}');`);
assert.deepEqual(JSON.parse(run(`SELECT farm_v2_terrace.commit_private_gonggong_v1('${actor}','prior-week','${team}','${priorWeek}');`)),{status:"closed"});
run("update farm_v2_terrace.live_tiles_v1 set barrier=1 where layer_no=12 and slot=119");
assert.deepEqual(JSON.parse(run(hit("terraces-not-cleared"))),{status:"closed"});
run("update farm_v2_terrace.live_tiles_v1 set barrier=0 where layer_no=12 and slot=119");
const state=()=>run(`select
 (select is_open::text||':'||committed_strikes from farm_v2_terrace.live_gonggong_v1)||':'||
 coalesce((select mark_taps from farm_v2_terrace.live_seat_day_v1),0)||':'||
 coalesce((select assist_taps from farm_v2_terrace.live_seat_day_v1),0)||':'||
 coalesce((select sum(marks) from farm_v2_terrace.native_seat_mark_entries_v1),0)||':'||
 coalesce((select effective_base_breaks from farm_v2_terrace.live_actor_team_scores_v1),0)||':'||
 (select count(*) from farm_v2_terrace.live_team_scores_v1)||':'||
 (select count(*) from farm_v2_terrace.personal_score_receipts_v1)||':'||
 (select count(*) from farm_v2_terrace.mutation_receipts_v1)||':'||
 (select count(*) from gonggong_fixture.simulated_draws);`);
assert.equal(state(),"true:0:0:0:0:0:0:0:0:0");
assert.match(run(`BEGIN; ${hit("rollback")} ROLLBACK;`),/"damage": 136/);
assert.equal(state(),"true:0:0:0:0:0:0:0:0:0");
for(const name of ["unsupported-t02","treasure-not-settled","false-treasure-attestation"]){
 run(`DO $failure$ BEGIN BEGIN PERFORM farm_v2_terrace.commit_private_gonggong_v1('${actor}','${name}','${team}','${week}');
 RAISE EXCEPTION 'EXPECTED_REFUSAL'; EXCEPTION WHEN raise_exception THEN
 IF SQLERRM<>'GONGGONG_AUTHORITY_UNCONFIRMED' THEN RAISE; END IF;
 END;END $failure$;`);
 assert.equal(state(),"true:0:0:0:0:0:0:0:0:0");
}
function session(name) {
 const proc=spawn(psql,opts,{env:{...env,PGAPPNAME:name}});
 const rl=createInterface({input:proc.stdout});let current,seq=0,error="";
 rl.on("line",line=>{
  if(!current) return;
  if(line===current.marker){const p=current;current=undefined;p.resolve(p.lines.join("\n"));}
  else current.lines.push(line);
 });
 proc.stderr.on("data",s=>{error+=s;});
 proc.on("exit",code=>current?.reject(Error("psql fixture exit "+code+": "+error)));
 proc.on("error",e=>current?.reject(e));
 return {call(sql){assert(!current);return new Promise((resolve,reject)=>{
  const marker="__GONGGONG_SQL_"+ ++seq +"__";current={resolve,reject,marker,lines:[]};
  proc.stdin.write(sql+"\n\\echo "+marker+"\n");
 });},close(){proc.stdin.end();proc.kill();}};
}
const a=session("gonggong_fixture_a"),b=session("gonggong_fixture_b");
async function wait(){
 for(let i=0;i<35;i++){
  const blocked=run("select wait_event from pg_stat_activity where application_name='gonggong_fixture_b' and wait_event_type='Lock'");
  if(blocked)return blocked;
  await delay(50);
 }
 throw Error("second native session did not wait");
}
const timeout=setTimeout(()=>{a.close();b.close();process.exit(1);},30000);
try{
 await a.call("BEGIN;");
 const first=JSON.parse(await a.call(hit("same")));
 const replay=b.call(hit("same"));
 assert.equal(await wait(),"advisory");
 await a.call("COMMIT;");
 assert.deepEqual(JSON.parse(await replay),first);
 assert.deepEqual(first,{status:"ok",damage:136,marks:2});
 assert.equal(state(),"true:1:1:0:2:136:0:1:1:1");
 await a.call("BEGIN;");
 assert.deepEqual(JSON.parse(await a.call(hit("distinct-a"))),{status:"ok",damage:136,marks:2});
 const distinct=b.call(hit("distinct-b"));
 assert.notEqual(await wait(),"advisory");
 await a.call("COMMIT;");
 assert.deepEqual(JSON.parse(await distinct),{status:"ok",damage:136,marks:2});
 assert.equal(state(),"true:3:3:0:6:408:0:3:3:3");
 assert.equal(run("select count(*) from terrace_chest.native_tap_links_v1"),"3");
 assert.equal(run("select marks from farm_v2_terrace.live_actor_team_scores_v1"),"0");
 assert.equal(run("select count(*) from farm_v2_terrace.native_seat_mark_entries_v1"),"3");
 assert.deepEqual(JSON.parse(run(hit("no-assist-conversion"))),{status:"daily_limit"});
 assert.equal(state(),"true:3:3:0:6:408:0:3:3:3");
 assert.equal(run("select count(*) from information_schema.columns where table_schema='farm_v2_terrace' and table_name='live_gonggong_v1' and column_name ~ 'barrier|hit_points|health'"),"0");
 run("update farm_v2_terrace.live_gonggong_v1 set is_open=false");
 assert.deepEqual(JSON.parse(run(hit("lifecycle-closed"))),{status:"closed"});
 assert.deepEqual(JSON.parse(run(hit("same"))),first);
 assert.equal(state(),"false:3:3:0:6:408:0:3:3:3");
 console.log("PASS PG16 native unbreakable Gonggong: all 3 mark hits scored 136, no HP/assist/harmony, native closure and replay, concurrent exact/other keys and complete rollback, unavailable authority refused");
}finally{clearTimeout(timeout);a.close();b.close();}
