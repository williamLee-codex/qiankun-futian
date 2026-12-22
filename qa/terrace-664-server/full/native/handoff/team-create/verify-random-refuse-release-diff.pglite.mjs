import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,captain,member,team,op,core]=[1,2,3,4,5,7].map(id),week="2026-12-21",term="2026-12-21 00:00:00Z";
const read=name=>readFileSync("docs/sql/candidates/"+name,"utf8");
const base=readFileSync(new URL("./verify-random-dual-db-seat-diff.pglite.mjs",import.meta.url),"utf8").match(/await db\.exec\(`([\s\S]+?)\x60\)/)[1];
const fixture=base.replace(/\$\{(\w+)\}/g,(_,k)=>({actor,captain,member,team,op,week,term}[k]))
 .replace("request_id text,lane smallint);","request_id text,lane smallint,seat_no smallint,admission_kind text CHECK(admission_kind IN ('direct_join','ordinary_create')),UNIQUE(actor_id,request_id));");
const call=async(q,...args)=>(await db.query(q,args)).rows[0].x;
const rec=(op,step,provider,receipt)=>call("SELECT farm_v2_terrace.record_random_recovery_step_v1($1,$2,$3,$4) x",op,step,provider,receipt);
const refuse=(op,proof)=>call("SELECT farm_v2_terrace.refuse_confirmed_random_pair_v1($1,$2,$3) x",op,actor,proof);
const release=(op,proof)=>call("SELECT farm_v2_terrace.release_refused_random_pair_v1($1,$2,$3) x",op,actor,proof);
async function seed(o,proof,step){
 await db.query("INSERT INTO farm_v2_terrace.random_recovery_v1(operation_id,actor_id,request_key,week,team_id,captain_id,captain_seated_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[o,actor,"match-"+o,week,team,captain,term]);
 await rec(o,"farm_reserve","farm","reserve-"+o);
 await rec(o,step,"core",proof);
}
try{
 await db.exec(fixture);
 await db.exec("CREATE TABLE public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text)");
 await db.exec(read("0015_farm_v2_terrace_random_recovery.candidate.sql"));
 await db.exec("SET farm_v2.terrace_random_admission_install='reviewed-candidate';SET farm_v2.terrace_random_confirmed_admit_install='reviewed-candidate';SET farm_v2.terrace_random_refuse_release_install='reviewed-candidate'");
 await db.exec(read("farm-terrace-random-dual-db-admission.candidate.sql"));
 await db.exec(read("farm-terrace-native-random-confirmed-admit.candidate.sql"));
 await db.exec(read("farm-terrace-native-random-refuse-release.candidate.sql"));
 await seed(op,core,"core_create");
 assert.equal((await refuse(op,core)).status,"unconfirmed","OFF is not definitive refusal");
 await db.exec("UPDATE farm_v2_terrace.random_dual_db_admission_gate_v1 SET enabled=true");
 assert.equal((await refuse(op,core)).status,"unconfirmed","no actual refusal is not definitive");
 await db.exec("UPDATE farm_v2_terrace.random_opt_in_v1 SET enabled=false");
 assert.equal((await refuse(op,id(9))).status,"unconfirmed");
 const refusal=await refuse(op,core);
 assert.equal(refusal.status,"refused");assert.equal(refusal.receipt,"refuse:"+op+":captain_opted_out");
 assert.deepEqual(await refuse(op,core),refusal);
 assert.equal((await release(op,refusal.receipt)).status,"unconfirmed","cannot release newly-created friendship before Core exact revert ACK");
 await rec(op,"core_revert_created","core","core-reverted-exact");
 assert.equal((await release(op,"another-revert")).status,"unconfirmed");
 const released=await release(op,"core-reverted-exact");
 assert.equal(released.status,"released");assert.deepEqual(await release(op,"core-reverted-exact"),released);
 const other=id(11);
 await seed(other,id(12),"core_existing");
 await db.query("UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=$1 WHERE seat_no=3",[actor]);
 assert.equal((await refuse(other,id(12))).status,"unconfirmed","a live seat is not compensated");
 await db.query("UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=NULL WHERE seat_no=3");
 await db.exec("UPDATE farm_v2_terrace.team_seats_v1 SET seated_at=seated_at+interval '1 second' WHERE role='captain'");
 const replaced=await refuse(other,id(12));
 assert.equal(replaced.receipt,"refuse:"+other+":captain_replaced");
 assert.equal((await release(other,replaced.receipt)).status,"released");
 assert.equal(await call("SELECT has_function_privilege('farm_v2_runtime','farm_v2_terrace.release_refused_random_pair_v1(uuid,uuid,text)','EXECUTE') x"),false);
 assert.equal(await call("SELECT count(*)::int x FROM farm_v2_terrace.team_admission_receipts_v1"),0);
 console.log("FARM_RANDOM_REFUSE_EXACT_RELEASE_DIFF_PASS");
}finally{await db.close();}
