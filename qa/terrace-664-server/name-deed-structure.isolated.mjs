// Isolated name-deed structure only. Synthetic rows are not issuance evidence.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
const engine=process.env.TERRACE_QA_PGLITE_MODULE;
if(!engine||!isAbsolute(engine)||process.env.TERRACE_NAME_DEED_PROOF!=="local-in-memory-only")
 throw Error("Use only an explicitly selected local PGlite installation");
const {PGlite}=await import(pathToFileURL(engine).href);
const db=new PGlite();
const [owner,newCaptain,team,team2,r1,r2]=Array.from({length:6},(_,i)=>'22000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
const week='2026-12-21', tenure='2026-12-21T02:00:00Z', check='2026-12-21T04:00:00Z';
try {
 await db.exec(`create schema farm_v2_terrace;
 create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
 create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
 create table farm_v2_terrace.team_seats_v1(week date,team_id uuid,occupant_id uuid,seated_at timestamptz,role text,role_ordinal int);
 create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as $$begin raise exception 'immutable';end$$;
 create function public.farm_v2_identity_active(uuid) returns boolean language sql as $$select true$$;
 create function farm_v2_terrace.week_clock_v1(p_now timestamptz) returns table(week date,weekly_closed boolean)
 language sql immutable set search_path=pg_catalog as $clock$
 with local_clock as(select p_now at time zone 'Asia/Taipei' as ts)
 select date_trunc('week',ts-interval '5 hours')::date,
 extract(isodow from ts)=1 and ts::time>=time '05:00' and ts::time<time '08:00' from local_clock
 $clock$;`);
 await db.exec(readFileSync("docs/sql/candidates/0017_farm_v2_terrace_name_deed_authority.candidate.sql","utf8"));
 const read=(at)=>db.query("select * from farm_v2_terrace.read_current_name_deed_v1($1,$2,$3)",[team,week,at]);
 const own=(a,k,r)=>db.query("insert into farm_v2_terrace.name_deed_ownership_v1 values($1,$2,$2,$3,'2026-12-20')",[a,k,r]);
 const assign=(t,n,k)=>db.query("insert into farm_v2_terrace.name_deed_week_assignment_v1 values($1,$2,$3,$4,$5,$5)",[week,t,n,k,tenure]);
 assert.equal((await read(check)).rows.length,0);
 await db.query("insert into farm_v2_terrace.team_weeks_v1 values($1,$2),($1,$3)",[week,team,team2]);
 await db.query("insert into farm_v2_terrace.team_seats_v1 values($1,$2,$3,$4,'captain',1)",[week,team,owner,tenure]);
 await own(owner,'reviewed-name',r1);
 await assert.rejects(own(owner,'different-name',r2),{code:"23505"});
 await assert.rejects(own(newCaptain,'reviewed-name',r2),{code:"23505"});
 await assert.rejects(assign(team,newCaptain,'reviewed-name'),{code:"23503"});
 await assign(team,owner,'reviewed-name');
 await assert.rejects(assign(team2,owner,'reviewed-name'),{code:"23505"});
 assert.equal((await read(check)).rows[0].owner_id,owner);
 assert.equal((await read('2026-12-20T22:00:00Z')).rows.length,0);
 assert.equal((await read('2026-12-28T02:00:00Z')).rows.length,0);
 await db.query("update farm_v2_terrace.team_seats_v1 set occupant_id=$1 where team_id=$2",[newCaptain,team]);
 assert.equal((await read(check)).rows.length,0);
 await db.query("update farm_v2_terrace.team_seats_v1 set occupant_id=$1,seated_at=seated_at+interval '1 minute' where team_id=$2",[owner,team]);
 assert.equal((await read(check)).rows.length,0);
 await assert.rejects(db.exec("update farm_v2_terrace.name_deed_ownership_v1 set display_name='changed'"),/immutable/);
 const acl=await db.query(`select has_table_privilege('farm_v2_runtime','farm_v2_terrace.name_deed_ownership_v1','INSERT') as writes,
 has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_current_name_deed_v1(uuid,date,timestamptz)','EXECUTE') as reads`);
 assert.deepEqual(acl.rows,[{writes:false,reads:false}]);
 console.log("NAME_DEED_STRUCTURE_PASS empty, owner uniqueness, weekly assignment, Taipei rollover, tenure loss, immutability, ACL");
} finally {await db.close();}
