import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const native=async(file,name)=>{
 const sql=await readFile(new URL("../../deploy/farm-v2-api/migrations/"+file,import.meta.url),"utf8");
 const functionSql=sql.slice(sql.indexOf("CREATE FUNCTION farm_v2_terrace."+name)).split(/(?<=\$[a-z]+\$;)\s+(?=REVOKE)/)[0];
 await db.exec(functionSql.split("REVOKE ALL")[0]);
};
try{
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE farm_v2_runtime;
 CREATE SCHEMA farm_v2_terrace;
 CREATE TABLE farm_v2_terrace.auto_hunt_run_control_v1(singleton bool,enabled bool);
 CREATE TABLE farm_v2_terrace.auto_hunt_team_opt_in_v1(week date,team_id uuid,actor_id uuid,seated_at timestamptz,enabled bool,revision int);
 CREATE TABLE farm_v2_terrace.team_seats_v1(week date,team_id uuid,occupant_id uuid,seated_at timestamptz);
 CREATE TABLE farm_v2_terrace.auto_hunt_entitlement_v1(actor_id uuid,acquired_at timestamptz);
 CREATE FUNCTION public.farm_v2_identity_active(a uuid) RETURNS boolean LANGUAGE sql AS $$SELECT right(a::text,1)<>'4'$$;
 INSERT INTO farm_v2_terrace.auto_hunt_run_control_v1 VALUES(true,false);`);
 await native("terrace-grid-read-v1-up.sql","week_clock_v1");
 await native("terrace-live-counters-v1-up.sql","live_clock_v1");
 for(const f of ["auto-hunt-daily-clock.sql","auto-hunt-due-discovery.sql"]) await db.exec(await readFile(new URL(f,import.meta.url),"utf8"));
 const actor=i=>"00000000-0000-4000-8000-00000000000"+i;
 const team=actor(9),monday="2026-12-14";
 for(let i=1;i<=6;i++){
   await db.query("INSERT INTO farm_v2_terrace.auto_hunt_team_opt_in_v1 VALUES($1,$2,$3,'2026-12-14 06:00+08',$4,1)",[monday,team,actor(i),i!==5]);
   await db.query("INSERT INTO farm_v2_terrace.team_seats_v1 VALUES($1,$2,$3,$4)",[monday,team,actor(i),i===3?"2026-12-14 07:00+08":"2026-12-14 06:00+08"]);
   if(i!==6)await db.query("INSERT INTO farm_v2_terrace.auto_hunt_entitlement_v1 VALUES($1,'2026-12-13 00:00+08')",[actor(i)]);
 }
 const due=async(t,afterTeam=null,afterActor=null,limit=32)=>(await db.query("SELECT actor_id FROM farm_v2_terrace.read_due_native_auto_hunts_qa_v1($1,$2,$3,$4)",[t,afterTeam,afterActor,limit])).rows.map(r=>r.actor_id);
 assert.deepEqual(await due(monday+" 08:00+08"),[]);
 await db.exec("UPDATE farm_v2_terrace.auto_hunt_run_control_v1 SET enabled=true");
 assert.deepEqual(await due(monday+" 07:59:59+08"),[]);
 assert.deepEqual(await due(monday+" 08:00+08"),[actor(1),actor(2)]);
 assert.deepEqual(await due("2026-12-15 04:59:59+08"),[]);
 assert.deepEqual(await due("2026-12-15 05:00+08"),[actor(1),actor(2)]);
 assert.deepEqual(await due(monday+" 08:00+08",team,actor(1),1),[actor(2)]);
 assert.deepEqual(await due(monday+" 08:00+08",team,null),[]);
 assert.deepEqual(await due(monday+" 08:00+08",null,null,65),[]);
 assert.deepEqual(await due("infinity"),[]);
 assert.equal((await db.query("SELECT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_due_native_auto_hunts_qa_v1(timestamptz,uuid,uuid,integer)','EXECUTE') AS allowed")).rows[0].allowed,false);
 console.log("AUTO_HUNT_DUE_DISCOVERY_PASS");
}finally{await db.close();}
