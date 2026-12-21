// Disposable Windows PG18 loopback only. Requires the exact read-only Core capacity definitions as TERRACE_CORE_CAPACITY_SOURCE.
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import assert from "node:assert/strict";
const {Client}=createRequire(join(process.env.TERRACE_QA_DEPS,"package.json"))("pg");
assert.equal(process.env.FARM_TERRACE_NATIVE_PROOF,"new-scram-loopback-only");
const root=process.env.TERRACE_QA_ROOT, ref="a1c9a92bc10b704334f4197ad07c22fb1b8ca4c4", dbName="farm_terrace_native_random_explicit";
const connect=(database)=>new Client({host:"127.0.0.1",port:55819,user:"postgres",password:process.env.PGPASSWORD,database,ssl:false,statement_timeout:20000});
const a0=connect("postgres"); await a0.connect();
assert.deepEqual((await a0.query("select host(inet_server_addr()) h,inet_server_port() p,current_setting('server_version_num')::int v,current_database() d")).rows,[{h:"127.0.0.1",p:55819,v:180004,d:"postgres"}]);
const adminSql=(path)=>execFileSync("git",["show",ref+":"+path],{cwd:root,maxBuffer:2_000_000,encoding:"utf8"});
await a0.query("create database "+dbName); await a0.end();
const pg=connect(dbName);await pg.connect();
const readonly=async(q,values)=>(await pg.query(q,values)).rows;
const one=async(q,values)=>(await readonly(q,values))[0].out;
const c=(n)=>"22000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [owner,friend,poor,busy,fall,race,other]=Array.from({length:7},(_,i)=>c(i+1));
const books=[owner,friend,poor,busy,fall,race,other];
const runtimes=[];
try{
 await pg.query(await readFile(join(root,"qa/farm-coin-isolation/fixture.sql"),"utf8"));
 await pg.query("DO $$BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END$$; "+
 "CREATE TABLE public.platform_friendships(user_a_id uuid NOT NULL,user_b_id uuid NOT NULL,status text NOT NULL,PRIMARY KEY(user_a_id,user_b_id)); "+
 "CREATE TABLE public.farm_v2_authorization_attempt(id uuid PRIMARY KEY,user_id text NOT NULL,request_id text NOT NULL,action text NOT NULL,state text NOT NULL); "+
 "CREATE OR REPLACE FUNCTION public.farm_v2_identity_active(p uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS 'SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=p)'; "+
 "CREATE FUNCTION public.farm_v2_effective_paid_crystals(uuid) RETURNS integer LANGUAGE sql STABLE SET search_path='' AS 'SELECT 0';");
 const friendDdl=(await readFile(join(root,"artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0131_farm_v2_friend_operation_barrier.sql"),"utf8")).match(/CREATE OR REPLACE FUNCTION public\.farm_v2_read_friend_access[\s\S]+?\$fn\$;/)?.[0];
 assert.ok(friendDdl);
 await pg.query(friendDdl.replace(/\r\n/g,'\n'));
 const got=await one("select encode(sha256(convert_to(pg_get_functiondef('public.farm_v2_read_friend_access(uuid,uuid)'::regprocedure),'UTF8')),'hex') out");
 assert.equal(got,"fa167c6eec38114bd334bc794fcbf1d19624e83d62cb773013af2701ec49bd0f","exact friend authority hash; don't edit the guard");
 await pg.query((await readFile(join(root,"lib/db/migrations/0004_farm_v2_local_coin_bank.sql"),"utf8")).split(/\r?\n/).slice(0,86).join("\n"));
 const before=["grid-read","team-seats","live-counters","private-tap-lock","sealed-team-grid","mutation-receipts","personal-score-receipts","break-week-snapshot","team-direct-admission","team-create-ordinary"];
 await pg.query(adminSql("lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql"));
 for(const f of before)try{await pg.query(adminSql("deploy/farm-v2-api/migrations/terrace-"+f+"-v1-up.sql"));}catch(e){throw Error(f+" "+e.code+" "+e.message);}
 await pg.query("insert into auth.users(id) select x from unnest($1::uuid[]) x",[books]);
 for(const a of books){await pg.query("insert into farm_v2_bank.wallets(user_id,balance) values($1,$2)",[a,a===poor?87:300]);await pg.query("insert into farm_v2_terrace.approved_team_name_v1 values($1,$2,$3,clock_timestamp()+interval '5 min')",[a,"QA "+a.slice(-2),"qa:"+a]);}
 const bal=(a)=>one("select balance::int out from farm_v2_bank.wallets where user_id=$1",[a]);
 const attempt=async(a,r,path="create")=>{const i=randomUUID();await pg.query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,$4,'OPEN')",[i,a,r,"POST:/farm/v2/terrace/team/"+path]);return i};
 const r=connect(dbName);await r.connect();runtimes.push(r);await r.query("set session authorization farm_v2_runtime");
 const r2=connect(dbName);await r2.connect();runtimes.push(r2);await r2.query("set session authorization farm_v2_runtime");
 const creation="select farm_v2_terrace.create_ordinary_team_v1($1,$2,$3,$4,$5::smallint) out";
 const cr=(a,rr,i,cli=r)=>cli.query(creation,[a,i,rr,"QA "+a.slice(-2),1]).then(x=>x.rows[0].out);
 const joinSql="select farm_v2_terrace.join_direct_friend_team_v1($1,$2,$3,$4) out";
 const jo=(a,rr,i,t)=>r.query(joinSql,[a,i,rr,t]).then(x=>x.rows[0].out);
 const capSource=await readFile(process.env.TERRACE_CORE_CAPACITY_SOURCE,"utf8");
 await pg.query("alter table public.farm_v2_player_state add column if not exists warehouse_state jsonb not null default '{}'::jsonb");
 await pg.query(capSource);
 await pg.query("insert into public.farm_v2_player_state(user_id) select x::text from unnest($1::uuid[]) x",[books]);
 await pg.query("set farm_v2.terrace_isolated='native-random-only'");
 for(const f of ["0013_farm_v2_terrace_native_random_opt_in.candidate.sql","0014_farm_v2_terrace_native_random_roster.candidate.sql","0016_farm_v2_terrace_native_ordinary_match.isolated.sql"])
  await pg.query(await readFile(join(root,"docs/sql/candidates",f),"utf8"));
 await pg.query("update farm_v2_terrace.team_admission_control_v1 set ordinary_create_enabled=true,direct_enabled=true where singleton");
 const origin=await cr(owner,"seed-create",await attempt(owner,"seed-create"));const t=origin.teamId,week=origin.week;
 assert.equal(origin.status,"created");
 await pg.query("insert into public.platform_friendships values(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),'active')",[friend,owner]);
 assert.equal((await jo(friend,"seed-friend",await attempt(friend,"seed-friend","join"),t)).status,"joined");
 await pg.query("update farm_v2_terrace.random_opt_in_gate_v1 set enabled=true");
 await pg.query("insert into farm_v2_terrace.random_opt_in_v1 select week,team_id,occupant_id,seated_at,true,1 from farm_v2_terrace.team_seats_v1 where team_id=$1 and role='captain'",[t]);
 const match=(a,k,i)=>r.query("select farm_v2_terrace.match_native_ordinary_team_v1($1,$2,$3,$4) out",[a,i,k,week]).then(x=>x.rows[0].out);
 const snap=(a)=>one("select jsonb_build_array((select count(*) from public.platform_friendships where $1::uuid in(user_a_id,user_b_id)),(select count(*) from farm_v2_terrace.team_seats_v1 where occupant_id=$1),(select count(*) from farm_v2_terrace.team_admission_receipts_v1 where actor_id=$1)) out",[a]);
 let i=await attempt(other,"random-qa","match");
 assert.equal((await match(other,"random-qa",i)).status,"closed");
 await pg.query("update farm_v2_terrace.random_admission_gate_v1 set enabled=true");
 await pg.query("begin");await pg.query("lock table public.platform_friendships in row exclusive mode");
 assert.equal((await match(other,"random-qa",i)).status,"retryable_busy");
 await pg.query("rollback");
 assert.deepEqual(await snap(other),[0,0,0]);
 let o=await match(other,"random-qa",i);assert.equal(o.status,"joined");assert.deepEqual(await match(other,"random-qa",i),o);
 assert.deepEqual(await snap(other),[1,1,1]);
 await pg.query("insert into public.platform_friendships select least($1::uuid,u),greatest($1::uuid,u),'active' from (select gen_random_uuid() u from generate_series(1,30)) q",[poor]);
 const poor0=await snap(poor), pi=await attempt(poor,"fail-capacity","match");
 await assert.rejects(match(poor,"fail-capacity",pi),/FRIEND_CAPACITY_FULL/);assert.deepEqual(await snap(poor),poor0);
 await pg.query("create function public.fail_isolated_random_receipt() returns trigger language plpgsql as $$begin if new.admission_kind='ordinary_random' then raise exception 'FIXTURE_POST_FRIEND_FAILURE';end if;return new;end$$;create trigger fail_isolated_random_receipt before insert on farm_v2_terrace.team_admission_receipts_v1 for each row execute function public.fail_isolated_random_receipt()");
 const fi=await attempt(fall,"fail-after-friend","match");
 await assert.rejects(match(fall,"fail-after-friend",fi),/FIXTURE_POST_FRIEND_FAILURE/);assert.deepEqual(await snap(fall),[0,0,0]);
 await pg.query("drop trigger fail_isolated_random_receipt on farm_v2_terrace.team_admission_receipts_v1");
 await pg.query("insert into public.platform_friendships values(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),'blocked')",[fall,owner]);
 assert.equal((await match(fall,"fail-after-friend",fi)).status,"no_candidate");
 assert.deepEqual(await snap(fall),[1,0,0]);
 console.log("NATIVE_RANDOM_ORDINARY_PASS: exact Core capacity, bounded lock retry, friendship + native seat/receipt, replay, cap rejection, post-friend rollback, blocked pair");
}finally{for(const c of runtimes)await c.end();await pg.end()}
