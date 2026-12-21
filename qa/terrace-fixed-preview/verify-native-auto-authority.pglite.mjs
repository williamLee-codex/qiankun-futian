// Disposable PGlite scope. Tests new authorization and controls, not the 49 debit.
import { readFileSync as read } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
if(!process.env.LOCAL_PGLITE_MODULE) throw Error("LOCAL_PGLITE_MODULE is required");
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const src="artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/";
const cand="docs/sql/candidates/";
const actor="10000000-0000-4000-8000-000000000000";
const other="10000000-0000-4000-8000-000000000001";
const t1="10000000-0000-4000-8000-000000000002";
const t2="10000000-0000-4000-8000-000000000003";
const buy="10000000-0000-4000-8000-000000000004";
const pay="10000000-0000-4000-8000-000000000005";
const at=new Date(Date.now()-60_000).toISOString();
let n=100;
const id=()=> "10000000-0000-4000-8000-"+String(n++).padStart(12,"0");
const query=(stmt,args=[])=>db.query(stmt,args);
const asRuntime=async(fn)=>{
 await db.exec("SET SESSION AUTHORIZATION farm_v2_runtime");
 try {return await fn();} finally {await db.exec("SET SESSION AUTHORIZATION postgres");}
};
try{
 await db.exec("CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE ROLE farm_v2_runtime;"+
  "CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;"+
  "CREATE TABLE public.farm_v2_authorization_attempt(id uuid PRIMARY KEY,user_id text NOT NULL,request_id text NOT NULL,action text NOT NULL,state text NOT NULL);"+
  "CREATE FUNCTION public.farm_v2_identity_active(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=$1) $$;");
 for(const f of ["0019_create_core_wallet_runtime.sql","0143_dual_crystal_pools.sql"])await db.exec(read(src+f,"utf8"));
 for(const f of ["grid-read","team-seats"])await db.exec(read("deploy/farm-v2-api/migrations/terrace-"+f+"-v1-up.sql","utf8"));
 for(const f of ["0017_farm_v2_terrace_auto_hunt_purchase.candidate.sql","0019_farm_v2_terrace_native_auto_hunt_opt_in.candidate.sql","0020_farm_v2_terrace_auto_hunt_purchase_authority.candidate.sql"])await db.exec(read(cand+f,"utf8"));
 await db.exec("GRANT USAGE ON SCHEMA farm_v2_terrace TO farm_v2_runtime;"+
 "GRANT EXECUTE ON FUNCTION farm_v2_terrace.set_native_auto_hunt_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) TO farm_v2_runtime;");
 const {week,weekly_closed}= (await query("select week::text,weekly_closed from farm_v2_terrace.week_clock_v1(clock_timestamp())")).rows[0];
 assert.equal(weekly_closed,false,"Run inside an open Farm week; don't change the production clock");
 await query("insert into auth.users values($1),($2)",[actor,other]);
 await query("insert into farm_v2_terrace.weeks_v1 values($1)",[week]);
 for(const [i,t] of [t1,t2].entries()){
   await query("insert into farm_v2_terrace.team_weeks_v1 values($1,$2)",[week,t]);
   await query("insert into farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal) values($1,$2,1,$3,$4,$5,'captain',1)",[week,t,actor,i+1,at]);
 }
 await query("insert into public.farm_v2_authorization_attempt values($1,$2,'buy-49','POST:/farm/v2/terrace/auto-hunt/purchase','OPEN')",[buy,actor]);
 const buyReq=async(a,k)=>asRuntime(async()=>(await query(
   "select farm_v2_terrace.purchase_auto_hunt_with_attempt_v1($1,$2,$3) value",[a,buy,k])).rows[0].value);
 assert.deepEqual(await buyReq(other,"buy-49"),{status:"identity_required"});
 assert.deepEqual(await buyReq(actor,"different"),{status:"identity_required"});
 assert.deepEqual(await buyReq(actor,"buy-49"),{status:"closed"});
 const flip=async(t,on,revision,key,who=actor, when=at)=>{
  if(!(await query("select 1 from public.farm_v2_authorization_attempt where request_id=$1",[key])).rows.length)
    await query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,'POST:/farm/v2/terrace/team/auto','OPEN')",[id(),actor,key]);
  const a=(await query("select id from public.farm_v2_authorization_attempt where request_id=$1",[key])).rows[0].id;
  return asRuntime(async()=>(await query("select farm_v2_terrace.set_native_auto_hunt_opt_in_v1($1,$2,$3,$4,$5,$6,$7,$8) value",[who,a,key,t,week,when,on,revision])).rows[0].value);
 };
 assert.equal((await flip(t1,true,0,"offgate")).status,"closed");
 await db.exec("update farm_v2_terrace.auto_hunt_run_control_v1 set enabled=true");
 assert.equal((await flip(t1,true,0,"missing")).status,"not_entitled");
 // A previously owned fixture, no test purchase/debit: isolate the new auth bridge.
 await query("insert into public.core_wallets(owner_id) values($1)",[actor]);
 await query("insert into public.core_wallet_ledger(id,wallet_id,owner_id,amount,currency,direction,idempotency_key,reason,reference_id,reference_type,free_crystal_amount,paid_crystal_amount) select $1,id,owner_id,49,'crystal','debit','farm-v2:terrace:auto-hunt:v1','farm_terrace_auto_hunt_purchase','terrace-auto-hunt-v1','farm_terrace_auto_hunt_purchase',20,29 from public.core_wallets where owner_id=$2",[pay,actor]);
 await query("insert into farm_v2_terrace.auto_hunt_entitlement_v1(actor_id,crystal_transaction_id) values($1,$2)",[actor,pay]);
 assert.deepEqual(await buyReq(actor,"buy-49"),{status:"already_owned",transactionId:pay});
 assert.deepEqual(await flip(t1,true,0,"enable1"),{status:"ok",enabled:true,revision:1});
 assert.deepEqual(await flip(t2,true,0,"enable2"),{status:"ok",enabled:true,revision:1});
 assert.equal((await flip(t1,false,1,"spoof",other)).status,"identity_required");
 assert.equal((await flip(t1,false,1,"wrongseat",actor,new Date(Date.now()-3000).toISOString())).status,"membership_required");
 await db.exec("delete from farm_v2_terrace.auto_hunt_entitlement_v1; update farm_v2_terrace.auto_hunt_run_control_v1 set enabled=false");
 assert.deepEqual(await flip(t1,false,1,"disable"),{status:"ok",enabled:false,revision:2});
 assert.deepEqual(await flip(t1,false,1,"disable"),{status:"ok",enabled:false,revision:2,replayed:true});
 assert.equal((await flip(t1,true,1,"disable")).status,"intent_conflict");
 assert.equal((await flip(t1,false,1,"stale")).status,"revision_conflict");
 assert.deepEqual((await query("select team_id,enabled from farm_v2_terrace.auto_hunt_team_opt_in_v1 order by team_id")).rows,[{team_id:t1,enabled:false},{team_id:t2,enabled:true}]);
 assert.equal((await query("select count(*)::int n from public.core_wallet_ledger")).rows[0].n,1);
 console.log("AUTO_HUNT_AUTHORITY_AND_STOP_PASS: bound actor and request, closed release gate, ownership replay without new debit, isolated seat switches, stop after gate/entitlement removal, revision/replay");
}catch(e){console.error(e.code,e.message,e.where,e.query);process.exitCode=1;}finally{await db.close();}
