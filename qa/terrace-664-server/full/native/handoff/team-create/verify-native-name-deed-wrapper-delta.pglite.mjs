import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);const db=new PGlite();
const a='22000000-0000-4000-8000-000000000001',b='22000000-0000-4000-8000-000000000002',t='22000000-0000-4000-8000-000000000003',op='22000000-0000-4000-8000-000000000004',receipt='22000000-0000-4000-8000-000000000005';
const one=async(q,v=[])=> (await db.query(q,v)).rows[0].out;
const run=()=>one("select farm_v2_terrace.purchase_native_name_deed_with_attempt_v1($1,$2,'test',$3,'2026-12-21','2026-12-21T05:00:00Z') out",[a,op,t]);
const owner=()=>db.exec('set session authorization postgres');const runtime=()=>db.exec('set session authorization farm_v2_runtime');
try{
 // Delta fixture ONLY: pre-verified owner purchase is represented by a receipt fixture;
 // no claim about production eligibility, wallet debit, or existing proof is made.
 await db.exec(`create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema farm_v2_terrace;grant usage on schema farm_v2_terrace to farm_v2_runtime;
 create table public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text);
 create function public.farm_v2_identity_active(uuid) returns boolean language sql as 'select $1 is not null';
 create function farm_v2_terrace.week_clock_v1(timestamptz) returns table(week date,weekly_closed boolean) language sql as $$select '2026-12-21'::date,false$$;
 create table farm_v2_terrace.name_deed_purchase_gate_v1(singleton boolean primary key,enabled boolean);insert into farm_v2_terrace.name_deed_purchase_gate_v1 values(true,false);
 create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
 create table farm_v2_terrace.team_seats_v1(week date,team_id uuid,role text,role_ordinal int,occupant_id uuid,seated_at timestamptz);
 create table farm_v2_terrace.weekly_team_identity_v1(week date,team_id uuid,name_key text,display_name text);
 create table farm_v2_terrace.name_deed_ownership_v1(owner_id uuid primary key,name_key text unique,purchase_receipt_id uuid,awarded_at timestamptz);
 create table farm_v2_terrace.name_deed_week_assignment_v1(week date,team_id uuid,owner_id uuid,name_key text,captain_seated_at timestamptz,assigned_at timestamptz,primary key(week,team_id),unique(week,owner_id));
 create function farm_v2_terrace.read_current_name_deed_v1(uuid,date,timestamptz) returns table(owner_id uuid,name_key text,captain_seated_at timestamptz) language sql as $$select a.owner_id,a.name_key,a.captain_seated_at from farm_v2_terrace.name_deed_week_assignment_v1 a where (a.team_id,a.week)=($1,$2) and a.assigned_at<=$3$$;
 create function farm_v2_terrace.read_name_deed_eligibility_v1(uuid,uuid,date,timestamptz,text,timestamptz) returns jsonb language sql as $$select jsonb_build_object('status','qualified','qualifies',true,'qualifyingWeeks',3)$$;
 create table farm_v2_terrace.fixture_calls(actor uuid);
 create function farm_v2_terrace.purchase_name_deed_v1(uuid,uuid,date,timestamptz,text) returns jsonb language plpgsql as $$begin if exists(select from farm_v2_terrace.name_deed_ownership_v1 where owner_id=$1) then return jsonb_build_object('status','already_owned','transactionId','${receipt}'); end if; insert into farm_v2_terrace.fixture_calls values($1);insert into farm_v2_terrace.name_deed_ownership_v1 values($1,$5,'${receipt}',clock_timestamp());return jsonb_build_object('status','purchased','transactionId','${receipt}');end$$;
 insert into farm_v2_terrace.team_weeks_v1 values('2026-12-21','${t}'); insert into farm_v2_terrace.team_seats_v1 values('2026-12-21','${t}','captain',1,'${a}','2026-12-21T05:00:00Z'); insert into farm_v2_terrace.weekly_team_identity_v1 values('2026-12-21','${t}','known-name','Known team');`);
 await db.exec("create table public.farm_v2_paid_operations(id uuid,user_id uuid,request_id text,action text,state text);create function public.core_wallet_spend_crystals(uuid,integer,text,text,text,text) returns jsonb language sql as 'select null::jsonb';revoke all on function public.core_wallet_spend_crystals(uuid,integer,text,text,text,text) from public,anon,authenticated,service_role,farm_v2_runtime;select set_config('farm_v2.terrace_core_crystal_spend_sha256',encode(sha256(convert_to(pg_get_functiondef('public.core_wallet_spend_crystals(uuid,integer,text,text,text,text)'::regprocedure),'UTF8')),'hex'),false);select set_config('farm_v2.terrace_core_crystal_spend_acl_sha256',(select encode(sha256(convert_to(coalesce(proacl,acldefault('f',proowner))::text,'UTF8')),'hex') from pg_proc where oid='public.core_wallet_spend_crystals(uuid,integer,text,text,text,text)'::regprocedure),false)");
 const sql=readFileSync('docs/sql/candidates/terrace-native-name-deed-formal-wrapper.candidate.sql','utf8');await db.exec(sql);
 await runtime();assert.equal((await run()).status,'identity_required');
 await owner();await db.query("insert into public.farm_v2_authorization_attempt values($1,$2,'test','POST:/farm/v2/terrace/name-deed/purchase','OPEN')",[op,a]);
 await runtime();assert.equal((await run()).status,'identity_required');await owner();await db.query("insert into public.farm_v2_paid_operations values($1,$2,'test','POST:/farm/v2/terrace/name-deed/purchase','OPEN')",[op,a]);
 await runtime();assert.equal((await run()).status,'closed');await owner();await db.exec('update farm_v2_terrace.name_deed_purchase_gate_v1 set enabled=true');
 await runtime();assert.equal((await one('select farm_v2_terrace.read_native_name_deed_status_v1($1) out',[b])).status,'not_eligible');assert.equal((await one('select farm_v2_terrace.read_native_name_deed_status_v1($1) out',[a])).status,'ok');
 assert.equal((await one("select farm_v2_terrace.purchase_native_name_deed_with_attempt_v1($1,$2,'test',$3,'2026-12-21','2026-12-21T05:01:00Z') out",[a,op,t])).status,'stale_scope');
 assert.equal((await run()).status,'purchased');assert.equal((await run()).status,'already_owned');await owner();assert.equal(await one('select count(*)::int out from farm_v2_terrace.fixture_calls'),1);assert.equal(await one('select count(*)::int out from farm_v2_terrace.name_deed_week_assignment_v1'),1);
 await runtime();assert.equal((await one('select farm_v2_terrace.read_native_name_deed_status_v1($1) out',[a])).assigned,true);await owner();assert.equal(await one("select has_function_privilege('authenticated','farm_v2_terrace.purchase_native_name_deed_with_attempt_v1(uuid,uuid,text,uuid,date,timestamptz)','execute') out"),false);
 console.log('TERRACE_NAME_DEED_WRAPPER_DELTA_PASS');
}catch(e){console.error(e);process.exitCode=1;}finally{await db.close();}
