import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import assert from "node:assert/strict";
const {Client}=createRequire(join(process.env.TERRACE_QA_DEPS,"package.json"))("pg");
assert.equal(process.env.FARM_TERRACE_NATIVE_PROOF,"new-scram-loopback-only");
const root=process.env.TERRACE_QA_ROOT, ref="a1c9a92bc10b704334f4197ad07c22fb1b8ca4c4", dbName="terrace_canonical_qa_1221_fault";
const connect=(database)=>new Client({host:"127.0.0.1",port:55652,user:"postgres",password:process.env.PGPASSWORD,database,ssl:false,statement_timeout:20000});
const a0=connect("postgres"); await a0.connect();
assert.deepEqual((await a0.query("select host(inet_server_addr()) h,inet_server_port() p,current_setting('server_version_num')::int v,current_database() d")).rows,[{h:"127.0.0.1",p:55652,v:180004,d:"postgres"}]);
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
 const c1=await attempt(owner,"native-create-1");
 assert.equal((await cr(owner,"native-create-1",c1)).status,"closed");
 assert.equal((await cr(owner,"native-create-1",randomUUID())).status,"identity_required");
 assert.equal(await bal(owner),300);
 // Only the throwaway local fixture scope is opened to exercise the unmodified native operations.
 await pg.query("update farm_v2_terrace.team_admission_control_v1 set ordinary_create_enabled=true,direct_enabled=true where singleton");
 const result=await cr(owner,"native-create-1",c1);
 assert.equal(result.status,"created");assert.equal(result.charged,88);assert.equal(await bal(owner),212);
 const t=result.teamId;
 assert.equal(await one("select role::text out from farm_v2_terrace.team_seats_v1 where team_id=$1 and seat_no=1 and occupant_id=$2",[t,owner]),"captain");
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.live_tiles_v1 where team_id=$1",[t]),664);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.live_tile_geometry_v1 where team_id=$1",[t]),664);
 assert.deepEqual(await cr(owner,"native-create-1",c1),result);
 assert.equal((await cr(owner,"native-create-2",await attempt(owner,"native-create-2"))).status,"already_created");
 assert.equal(await bal(owner),212);
 assert.equal(await one("select count(*)::int out from farm_v2_bank.ledger where user_id=$1 and amount=88 and direction='debit'",[owner]),1);
 const j=await attempt(friend,"native-join-1","join");
 assert.equal((await jo(friend,"native-join-1",j,t)).status,"not_eligible");
 await pg.query("insert into public.platform_friendships values(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),'active')",[friend,owner]);
 const joined=await jo(friend,"native-join-1",j,t);
 assert.equal(joined.status,"joined");assert.equal(joined.teamId,t);assert.equal(joined.seat,2);assert.equal(await bal(friend),300);
 const fc=await attempt(poor,"native-insufficient");
 const world=()=>readonly("select (select count(*)::int from farm_v2_terrace.team_weeks_v1) teams,(select count(*)::int from farm_v2_terrace.team_seats_v1) seats,(select count(*)::int from farm_v2_terrace.team_admission_receipts_v1) admissions,(select count(*)::int from farm_v2_bank.ledger) ledger");
 const snap=await world();assert.equal((await cr(poor,"native-insufficient",fc)).status,"insufficient_farm_coins");
 assert.deepEqual(await world(),snap);assert.equal(await bal(poor),87);
 await r.query("begin");assert.equal((await cr(fall,"native-rollback",await attempt(fall,"native-rollback"))).status,"created");await r.query("rollback");
 assert.deepEqual(await world(),snap);assert.equal(await bal(fall),300);
 await pg.query("create function public.reject_terrace_fixture_receipt() returns trigger language plpgsql set search_path='' as $$ begin if NEW.actor_id='22000000-0000-4000-8000-000000000005'::uuid then raise exception 'TERRACE_FIXTURE_RECEIPT_FAILURE'; end if; return NEW; end $$; create trigger reject_fixture_receipt before insert on farm_v2_terrace.ordinary_team_purchase_receipt_v1 for each row execute function public.reject_terrace_fixture_receipt()");
 await assert.rejects(cr(fall,"native-failure-after-debit",await attempt(fall,"native-failure-after-debit")),/TERRACE_FIXTURE_RECEIPT_FAILURE/);
 assert.deepEqual(await world(),snap);assert.equal(await bal(fall),300);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.ordinary_team_identity_v1 where creator_id=$1",[fall]),0);
 await pg.query("drop trigger reject_fixture_receipt on farm_v2_terrace.ordinary_team_purchase_receipt_v1; drop function public.reject_terrace_fixture_receipt()");
 const ri=await attempt(race,"native-race");
 await r.query("begin");
 const first=await cr(race,"native-race",ri);
 const racing=cr(race,"native-race",ri,r2);racing.catch(()=>{});
 let blocked=false;
 for(let k=0;k<30;k++){if(await one("select $2::int=any(pg_blocking_pids($1::int)) out",[r2.processID,r.processID])){blocked=true;break;}await new Promise(q=>setTimeout(q,50));}
 assert.ok(blocked);await r.query("commit");assert.deepEqual(await racing,first);assert.equal(await bal(race),212);
 const wk=first.week;
 // Allocate three legitimate memberships with independent trusted create calls, then verify fourth denied without debit.
 const another=await cr(other,"native-another",await attempt(other,"native-another"));
 const fallteam=await cr(fall,"native-fall-team",await attempt(fall,"native-fall-team"));
 for(const [i,o,t] of [[1,owner,result.teamId],[2,race,first.teamId],[3,other,another.teamId]]){
  await pg.query("insert into public.platform_friendships values(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),'active')",[busy,o]);
  const tag="native-limit-join-"+i;assert.equal((await jo(busy,tag,await attempt(busy,tag,"join"),t)).status,"joined");
 }
 const after=await world();
 assert.equal((await cr(busy,"native-limit-create",await attempt(busy,"native-limit-create"))).status,"team_limit");
 assert.deepEqual(await world(),after);assert.equal(await bal(busy),300);
 await pg.query("insert into public.platform_friendships values(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),'active')",[busy,fall]);
 assert.equal((await jo(busy,"native-limit-fourth",await attempt(busy,"native-limit-fourth","join"),fallteam.teamId)).status,"team_limit");
 assert.deepEqual(await world(),after);
 assert.equal(await one("select has_function_privilege('anon','farm_v2_terrace.create_ordinary_team_v1(uuid,uuid,text,text,smallint)','execute') out"),false);
 console.log("NATIVE_TEAM_PASS: 88 balance, captain 1, 664 tiles, friend seat 2 in same team, exact replay, other request no charge, insufficient, post-debit fault rollback, two sessions, 3-team limit, actual auth guard. Native random NOT implemented or asserted.");
}finally{for(const c of runtimes)await c.end();await pg.end()}
