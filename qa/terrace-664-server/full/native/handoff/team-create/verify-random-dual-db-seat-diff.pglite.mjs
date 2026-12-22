import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,captain,member,team,op]=[1,2,3,4,5].map(id), week="2026-12-21";
const term="2026-12-21 00:00:00Z";
const load=(f)=>readFileSync("docs/sql/candidates/"+f,"utf8");
try {
 await db.exec(`CREATE SCHEMA farm_v2_terrace; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE farm_v2_runtime;
 CREATE TABLE farm_v2_terrace.team_weeks_v1(week date,team_id uuid,PRIMARY KEY(week,team_id));
 CREATE TABLE farm_v2_terrace.ordinary_team_identity_v1(week date,team_id uuid);
 CREATE TABLE farm_v2_terrace.team_seats_v1(week date,team_id uuid,seat_no smallint,role text,role_ordinal smallint,occupant_id uuid,occupant_team_lane smallint,seated_at timestamptz);
 CREATE TABLE farm_v2_terrace.team_admission_receipts_v1(week date,team_id uuid,actor_id uuid,request_id text,lane smallint);
 CREATE TABLE farm_v2_terrace.random_opt_in_gate_v1(singleton boolean,enabled boolean);
 CREATE TABLE farm_v2_terrace.random_opt_in_v1(week date,team_id uuid,captain_id uuid,seated_at timestamptz,enabled boolean);
 CREATE FUNCTION public.farm_v2_identity_active(uuid) RETURNS boolean LANGUAGE sql AS 'SELECT $1 IS NOT NULL';
 CREATE FUNCTION farm_v2_terrace.week_clock_v1(timestamptz) RETURNS TABLE(week date,weekly_closed boolean)
 LANGUAGE sql AS $$SELECT DATE '${week}',false$$;
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES('${week}','${team}');
 INSERT INTO farm_v2_terrace.ordinary_team_identity_v1 VALUES('${week}','${team}');
 INSERT INTO farm_v2_terrace.team_seats_v1
 SELECT '${week}','${team}',n,case when n=1 then 'captain' else 'general' end,n,
 case n when 1 then '${captain}'::uuid when 2 then '${member}'::uuid end,
 case when n<=2 then 1 end,case when n<=2 then '${term}'::timestamptz end FROM generate_series(1,50)n;
 INSERT INTO farm_v2_terrace.random_opt_in_gate_v1 VALUES(true,true);
 INSERT INTO farm_v2_terrace.random_opt_in_v1 VALUES('${week}','${team}','${captain}','${term}',true);`);
 await db.exec(load("0015_farm_v2_terrace_random_recovery.candidate.sql"));
 await db.exec("SET farm_v2.terrace_random_admission_install='reviewed-candidate'");
 await db.exec(load("farm-terrace-random-dual-db-admission.candidate.sql"));
 await db.query("INSERT INTO farm_v2_terrace.random_recovery_v1(operation_id,actor_id,request_key,week,team_id,captain_id,captain_seated_at) VALUES($1,$2,'request-1',$3,$4,$5,$6)",[op,actor,week,team,captain,term]);
 const check = async receipt => (await db.query("SELECT seat_no,lane,actor_id,request_key FROM farm_v2_terrace.lock_random_dual_db_seat_v1($1,$2)",[op,receipt])).rows;
 assert.deepEqual(await check("core1"),[]);
 assert.equal((await db.query("SELECT has_function_privilege('farm_v2_runtime','farm_v2_terrace.lock_random_dual_db_seat_v1(uuid,text)','EXECUTE') AS allowed")).rows[0].allowed,false);
 await db.exec("UPDATE farm_v2_terrace.random_dual_db_admission_gate_v1 SET enabled=true");
 assert.deepEqual(await check("core1"),[]);
 await db.query("SELECT farm_v2_terrace.record_random_recovery_step_v1($1,'farm_reserve','farm','reserve1')",[op]);
 await db.query("SELECT farm_v2_terrace.record_random_recovery_step_v1($1,'core_create','core','core1')",[op]);
 assert.deepEqual(await check("wrong-receipt"),[]);
 await db.exec("BEGIN");
 assert.deepEqual(await check("core1"),[{seat_no:3,lane:1,actor_id:actor,request_key:"request-1"}]);
 assert.equal((await db.query("SELECT count(*)::int n FROM farm_v2_terrace.team_seats_v1 WHERE occupant_id IS NOT NULL")).rows[0].n,2);
 await db.exec("ROLLBACK");
 await db.exec("UPDATE farm_v2_terrace.random_opt_in_v1 SET enabled=false");
 assert.deepEqual(await check("core1"),[]);
 await db.exec("UPDATE farm_v2_terrace.random_opt_in_v1 SET enabled=true; UPDATE farm_v2_terrace.team_seats_v1 SET seated_at=seated_at+interval '1 second' WHERE role='captain'");
 assert.deepEqual(await check("core1"),[]);
 console.log("FARM_DUAL_DB_LOCK_DIFF_PASS");
} finally { await db.close(); }
