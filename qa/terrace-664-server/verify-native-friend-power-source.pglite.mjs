// Local data only: canonical native seats + Core friendship shape, no effect stub.
import assert from "node:assert/strict";
import { readFileSync as read } from "node:fs";
import { pathToFileURL } from "node:url";
if(!process.env.LOCAL_PGLITE_MODULE) throw Error("LOCAL_PGLITE_MODULE is required");
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const G="docs/sql/candidates/";
const uuid=i=>"7ac00000-0000-4000-8000-"+String(i).padStart(12,"0");
const actor=uuid(1),other=uuid(2),team=uuid(3),unseated=uuid(4);
try {
 await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE farm_v2_runtime; " +
  "CREATE TABLE public.platform_friendships(user_a_id uuid NOT NULL,user_b_id uuid NOT NULL,status text NOT NULL,blocked_by_user_id uuid,PRIMARY KEY(user_a_id,user_b_id));"+
  "CREATE TABLE active_fixture(id uuid PRIMARY KEY); "+
  "CREATE FUNCTION public.farm_v2_identity_active(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public.active_fixture WHERE id=$1) $$;");
 for(const kind of ["grid-read","team-seats"]) await db.exec(read("deploy/farm-v2-api/migrations/terrace-"+kind+"-v1-up.sql","utf8"));
 await db.exec(read(G+"terrace-native-friend-power-source.candidate.sql","utf8"));
 const at="2026-12-21T09:00:00+08:00",week="2026-12-21";
 await db.query("insert into active_fixture values($1),($2),($3)",[actor,other,unseated]);
 await db.query("insert into farm_v2_terrace.weeks_v1 values($1)",[week]);
 await db.query("insert into farm_v2_terrace.team_weeks_v1 values($1,$2)",[week,team]);
 await db.query("insert into farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal) values($1,$2,1,$3,1,$4,'captain',1)",[week,team,actor,at]);
 const count=async(who=actor,t=at)=>(await db.query("select farm_v2_terrace.lock_native_strike_friend_count_v1($1,$2,$3,$4) as n",[who,team,week,t])).rows[0].n;
 assert.equal(await count(),0); // Source exists and really has no active relationship.
 await db.query("insert into platform_friendships values($1,$2,'active',null),($1,$3,'blocked',$1),($1,$4,'active',$1)",[actor,other,uuid(5),uuid(6)]);
 assert.equal(await count(),1);
 await db.query("insert into platform_friendships select $1,('7ac00000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'active',NULL from generate_series(20,100) n",[actor]);
 assert.equal(await count(),80);
 await assert.rejects(count(unseated),/TERRACE_FRIEND_SCOPE_UNVERIFIED/);
 await assert.rejects(count(actor,"2026-12-21T05:30:00+08:00"),/TERRACE_FRIEND_SCOPE_UNVERIFIED/);
 assert.equal((await db.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.lock_native_strike_friend_count_v1(uuid,uuid,date,timestamptz)','execute') as grant")).rows[0].grant,false);
 await assert.rejects(db.exec(read(G+"terrace-shared-primary-entry.candidate.sql","utf8")),/TERRACE_SHARED_PRIMARY_AUTHORITY_REQUIRED/);
 await db.exec("ROLLBACK");
 assert.equal((await db.query("select to_regclass('farm_v2_terrace.auto_hunt_native_tap_batches_v1') as present")).rows[0].present,null);
 console.log("NATIVE_CORE_FRIEND_INPUT_PASS: active-only, blocked excluded, cap 80, seat/clock/ACL; shared adapter refuses absent exact effect writer");
} catch(e){console.error(e.code,e.message,e.where);process.exitCode=1;} finally {await db.close();}
