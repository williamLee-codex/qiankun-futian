import {pathToFileURL} from 'node:url';
if (!process.env.LOCAL_PGLITE_MODULE) throw Error('Point LOCAL_PGLITE_MODULE to installed PGlite dist/index.js');
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';
const d=new PGlite();const a='00000000-0000-0000-0000-000000000001',b='00000000-0000-0000-0000-000000000002',t='00000000-0000-0000-0000-000000000003',w='2026-12-21',at=new Date(Date.now()-60000).toISOString(),next=new Date(Date.now()-30000).toISOString();
await d.exec(`create schema farm_v2_terrace;create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
grant usage on schema farm_v2_terrace to farm_v2_runtime;
create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
create table farm_v2_terrace.team_seats_v1(week date,team_id uuid,role text,role_ordinal int,occupant_id uuid,seated_at timestamptz);
create table public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text);
create function public.farm_v2_identity_active(uuid) returns boolean language sql as $$ select true $$;
create function farm_v2_terrace.week_clock_v1(timestamptz) returns table(week date,weekly_closed boolean) language sql as $$ select '${w}'::date,false $$;
insert into farm_v2_terrace.team_weeks_v1 values('${w}','${t}');
insert into farm_v2_terrace.team_seats_v1 values('${w}','${t}','captain',1,'${a}','${at}');`);
await d.exec(readFileSync('docs/sql/candidates/0013_farm_v2_terrace_native_random_opt_in.candidate.sql','utf8'));
await d.exec(`
insert into public.farm_v2_authorization_attempt
select ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,
case when i in(3,8) then '${b}' else '${a}' end,'r'||i,case when i=2 then 'POST:/wrong' else 'POST:/farm/v2/terrace/team/random-opt-in' end,'OPEN' from generate_series(1,9) i;
set session authorization farm_v2_runtime;`);
async function run(id, actor, tenure, enabled, rev){return (await d.query('select farm_v2_terrace.set_random_opt_in_v1($1,$2,$3,$4,$5,$6,$7,$8) as r',[actor,'00000000-0000-0000-0000-'+String(id).padStart(12,0),'r'+id,t,w,tenure,enabled,rev])).rows[0].r;}
assert.equal((await run(1,a,at,true,0)).status,'closed');
await assert.rejects(d.query('select * from farm_v2_terrace.random_opt_in_v1'),/permission denied/);
await d.exec('set session authorization postgres; update farm_v2_terrace.random_opt_in_gate_v1 set enabled=true; set session authorization farm_v2_runtime;');
assert.equal((await run(2,a,at,true,0)).status,'identity_required');
assert.equal((await run(3,b,at,true,0)).status,'captain_required');
assert.deepEqual(await run(4,a,at,true,0),{status:'ok',enabled:true,revision:1});
assert.equal((await run(5,a,at,false,0)).status,'revision_conflict');
assert.deepEqual(await run(6,a,at,false,1),{status:'ok',enabled:false,revision:2});
assert.deepEqual(await run(4,a,at,true,0),{status:'ok',enabled:true,revision:1});
assert.equal((await run(4,a,at,false,0)).status,'intent_conflict');
assert.deepEqual(await run(6,a,at,false,1),{status:'ok',enabled:false,revision:2});
assert.equal((await run(9,a,next,true,2)).status,'captain_required');
console.log('11 isolated assertions passed: wrong scope/actor, stale tenure/CAS, exact replay/conflict');await d.close();
