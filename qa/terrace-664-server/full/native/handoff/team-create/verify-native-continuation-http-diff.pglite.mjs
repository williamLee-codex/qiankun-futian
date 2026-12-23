import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';import {randomUUID} from 'node:crypto';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);const db=new PGlite();
const src=p=>execFileSync('git',['show','a1c9a92:'+p],{encoding:'utf8',maxBuffer:4000000});const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const a='22000000-0000-4000-8000-000000000001',b='22000000-0000-4000-8000-000000000002';
const one=(q,v=[])=>db.query(q,v).then(r=>r.rows[0].out);const owner=()=>db.exec('set session authorization postgres');const runtime=()=>db.exec('set session authorization farm_v2_runtime');
const clock=w=>db.query("select set_config('qa.continuation_week',$1,false)",[w]);
async function attempt(actor,key,action){const op=randomUUID();await db.query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,$4,'OPEN')",[op,actor,key,'POST:/farm/v2/terrace/team/'+action]);return op;}
const balance=()=>one('select balance::int out from farm_v2_bank.wallets where user_id=$1',[a]);
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema auth;create table auth.users(id uuid primary key);create table public.core_wallet_ledger(id uuid primary key);create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,primary key(user_a_id,user_b_id));create table public.farm_v2_authorization_attempt(id uuid primary key,user_id text,request_id text,action text,state text);create function public.farm_v2_identity_active(uuid) returns boolean language sql as 'select exists(select from auth.users where id=$1)';create function public.farm_v2_effective_paid_crystals(uuid) returns integer language sql as 'select 0';`);
 const authority=src('artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0131_farm_v2_friend_operation_barrier.sql').match(/CREATE OR REPLACE FUNCTION public\.farm_v2_read_friend_access[\s\S]+?\$fn\$;/)[0];await db.exec(authority);
 await db.exec(src('lib/db/migrations/0004_farm_v2_local_coin_bank.sql').split('CREATE FUNCTION farm_v2_bank.read_balances')[0]);
 await db.exec(src('lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql'));
 for(const f of ['grid-read','team-seats','live-counters','private-tap-lock','sealed-team-grid','mutation-receipts','personal-score-receipts','break-week-snapshot','team-direct-admission','team-create-ordinary'])await db.exec(src('deploy/farm-v2-api/migrations/terrace-'+f+'-v1-up.sql'));
 await db.exec(read('terrace-weekly-identity-snapshots.candidate.sql'));
 await db.exec("set farm_v2.terrace_continuation_install='reviewed-candidate'");await db.exec(read('terrace-native-ordinary-continuation-closed.candidate.sql'));
 // Only the disposable local clock and roles change. The actual terrain, wallet,
 // native create/join, receipt guards and renewal functions remain unchanged.
 await db.exec("create or replace function farm_v2_terrace.week_clock_v1(p_now timestamptz) returns table(week date,weekly_closed boolean) language sql stable as $$select current_setting('qa.continuation_week')::date,false$$; grant execute on function farm_v2_terrace.set_continuation_choice_v1(uuid,uuid,text,date,uuid,timestamptz,boolean) to farm_v2_runtime;");
 await db.query('insert into auth.users values($1),($2)',[a,b]);await db.query('insert into farm_v2_bank.wallets(user_id,balance) values($1,300),($2,0)',[a,b]);await db.query("insert into farm_v2_terrace.approved_team_name_v1 values($1,'Renew QA','renew-qa',clock_timestamp()+interval '10 minutes')",[a]);await db.query("insert into public.platform_friendships values(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),'active')",[a,b]);
 await db.exec('update farm_v2_terrace.team_admission_control_v1 set ordinary_create_enabled=true,direct_enabled=true');await clock('2026-12-07');const ca=await attempt(a,'create-renew','create');await runtime();const t=await one("select farm_v2_terrace.create_ordinary_team_v1($1,$2,'create-renew','Renew QA',1::smallint) out",[a,ca]);if(t.status!=='created')throw Error('fixture create failed');await owner();
 await db.exec(read('terrace-native-ordinary-continuation-http-closed.candidate.sql'));
 assert.equal(await one("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_ordinary_continuation_choices_v1(uuid)','execute') out"),false);
 await db.exec("grant execute on function farm_v2_terrace.read_ordinary_continuation_choices_v1(uuid) to farm_v2_runtime");
 const readChoices=actor=>one('select farm_v2_terrace.read_ordinary_continuation_choices_v1($1) out',[actor]);
 await runtime();assert.equal((await readChoices(a)).status,'closed');await owner();
 await db.exec('update farm_v2_terrace.continuation_gate_v1 set enabled=true');
 await runtime();const captain=await readChoices(a);assert.equal(captain.status,'ok');assert.equal(captain.choices.length,1);assert.equal(captain.choices[0].teamId,t.teamId);assert.equal(captain.choices[0].enabled,false);assert.deepEqual(await readChoices(b),{status:'ok',week:'2026-12-07',choices:[]});await owner();
 const request='new-continuation-choice', op=await attempt(a,request,'renew-opt-in');
 await runtime();assert.equal((await one('select farm_v2_terrace.set_continuation_choice_v1($1,$2,$3,$4,$5,$6,true) out',[a,op,request,'2026-12-07',t.teamId,captain.choices[0].seatedAt])).status,'ok');assert.equal((await readChoices(a)).choices[0].enabled,true);await owner();
 await clock('2026-12-14');await runtime();assert.deepEqual(await readChoices(a),{status:'ok',week:'2026-12-14',choices:[]});await owner();
 console.log('CONTINUATION_HTTP_READ_CLOSED_ACTOR_TENURE_PASS');
} finally {await db.close();}
