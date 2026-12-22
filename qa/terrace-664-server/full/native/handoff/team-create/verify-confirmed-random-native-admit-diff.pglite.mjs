import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,captain,member,team,op,attempt,core]=[1,2,3,4,5,6,7].map(id),week="2026-12-21",term="2026-12-21 00:00:00Z";
const read=name=>readFileSync("docs/sql/candidates/"+name,"utf8");
const helperFixture=readFileSync(new URL("./verify-random-dual-db-seat-diff.pglite.mjs",import.meta.url),"utf8").match(/await db\.exec\(`([\s\S]+?)\x60\)/)[1];
const fixture=helperFixture.replace(/\$\{(\w+)\}/g,(_,k)=>({actor,captain,member,team,op,week,term}[k]))
 .replace("request_id text,lane smallint);","request_id text,lane smallint,seat_no smallint,admission_kind text CHECK(admission_kind IN ('direct_join','ordinary_create')),UNIQUE(actor_id,request_id));");
const call=(proof=core,access=attempt)=>
 db.query("select farm_v2_terrace.admit_confirmed_random_pair_v1($1,$2,$3,$4) as x",[op,actor,access,proof]).then(r=>r.rows[0].x);
const snap=async()=> (await db.query(`select
 (select count(*)::int from farm_v2_terrace.team_seats_v1 where occupant_id='${actor}') as seats,
 (select count(*)::int from farm_v2_terrace.team_admission_receipts_v1) as receipts,
 (select count(*)::int from farm_v2_terrace.random_recovery_step_v1 where step='farm_admit') as acknowledgements,
 (select state from farm_v2_terrace.random_recovery_v1 where operation_id='${op}') as state`)).rows[0];
try{
 await db.exec(fixture);
 await db.exec("CREATE TABLE public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text)");
 await db.exec(read("0015_farm_v2_terrace_random_recovery.candidate.sql"));
 await db.exec("SET farm_v2.terrace_random_admission_install='reviewed-candidate';SET farm_v2.terrace_random_confirmed_admit_install='reviewed-candidate'");
 await db.exec(read("farm-terrace-random-dual-db-admission.candidate.sql"));
 await db.exec(read("farm-terrace-native-random-confirmed-admit.candidate.sql"));
 await db.query("INSERT INTO farm_v2_terrace.random_recovery_v1(operation_id,actor_id,request_key,week,team_id,captain_id,captain_seated_at) VALUES($1,$2,'match-1',$3,$4,$5,$6)",[op,actor,week,team,captain,term]);
 await db.query("SELECT farm_v2_terrace.record_random_recovery_step_v1($1,'farm_reserve','farm','reserve-1')",[op]);
 await db.query("SELECT farm_v2_terrace.record_random_recovery_step_v1($1,'core_create','core',$2)",[op,core]);
 assert.equal((await call()).status,"unconfirmed");
 await db.query("INSERT INTO public.farm_v2_authorization_attempt VALUES($1,$2,'match-1','POST:/farm/v2/terrace/team/match','OPEN')",[attempt,actor]);
 assert.equal((await call()).status,"unconfirmed");
 await db.exec("UPDATE farm_v2_terrace.random_dual_db_admission_gate_v1 SET enabled=true");
 assert.equal((await call(id(9))).status,"unconfirmed");
 assert.equal((await call(core,id(8))).status,"unconfirmed");
 assert.equal((await db.query("SELECT has_function_privilege('farm_v2_runtime','farm_v2_terrace.admit_confirmed_random_pair_v1(uuid,uuid,uuid,uuid)','EXECUTE') AS ok")).rows[0].ok,false);
 await db.exec(`CREATE FUNCTION public.fail_random_admit() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.state='completed' THEN RAISE EXCEPTION 'POST_SEAT_RECEIPT_BREAK'; END IF; RETURN NEW; END$$;
 CREATE TRIGGER fail_random_admit BEFORE UPDATE ON farm_v2_terrace.random_recovery_v1 FOR EACH ROW EXECUTE FUNCTION public.fail_random_admit();`);
 await assert.rejects(call(),/POST_SEAT_RECEIPT_BREAK/);
 assert.deepEqual(await snap(),{seats:0,receipts:0,acknowledgements:0,state:"core_created"});
 await db.exec("DROP TRIGGER fail_random_admit ON farm_v2_terrace.random_recovery_v1");
 const joined=await call();
 assert.equal(joined.status,"joined");assert.equal(joined.teamId,team);assert.equal(joined.seat,3);
 assert.equal(joined.receipt,"admit:"+op);
 await db.exec("UPDATE farm_v2_terrace.random_dual_db_admission_gate_v1 SET enabled=false");
 assert.deepEqual(await call(),joined);
 assert.deepEqual(await snap(),{seats:1,receipts:1,acknowledgements:1,state:"completed"});
 console.log("FARM_RANDOM_CONFIRMED_NATIVE_ADMIT_DIFF_PASS");
}finally{await db.close();}
