import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
if(!process.argv[2]) throw Error('Supply existing node_modules path');
const {PGlite}=createRequire(resolve(process.argv[2],'verify.cjs'))('@electric-sql/pglite');
const pg=new PGlite(), actor='10000000-0000-4000-8000-000000000001', reviewer='20000000-0000-4000-8000-000000000001', staff='30000000-0000-4000-8000-000000000001';
const tid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const migration=p=>readFileSync(new URL('../../deploy/farm-v2-api/migrations/'+p+'.candidate.sql',import.meta.url),'utf8');
try {
 await pg.exec(`create schema platform;create schema core;create schema auth;create schema farm_v2_terrace;
 create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
 create table core.users(id uuid,auth_user_id uuid,status text,deleted_at timestamptz);
 create table platform.admin_operators(user_id uuid,status text);
 create table platform.admin_role_assignments(user_id uuid,role text,assigned_at timestamptz,revoked_at timestamptz);
 create table farm_v2_terrace.approved_team_name_v1(actor_id uuid,display_name text,name_key text,expires_at timestamptz,primary key(actor_id,display_name));
 create table farm_v2_terrace.ordinary_team_identity_v1(name_key text);
 create table platform.admin_audit_logs(id text primary key,actor_id text,actor_roles jsonb,action text,target_type text,target_id text,result text,occurred_at timestamptz,metadata jsonb,correlation_id text,request_id text,source text,created_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 insert into core.users values ('${actor}','${actor}','active',null),('${reviewer}','${staff}','active',null);
 insert into platform.admin_operators values('${reviewer}','active');
 insert into platform.admin_role_assignments values('${reviewer}','ADMIN',now()-interval '1 hour',null);`);
 await pg.exec(migration('terrace-team-name-manual-approval-v1'));
 await pg.exec(migration('terrace-team-name-requests-v1'));
 await pg.exec(migration('terrace-team-name-ticket-publish-v1'));
 const setUid=u=>pg.query("select set_config('test.uid',$1,false)",[u]);
 const req=async()=> (await pg.query("select farm_team_name_application_v1() status")).rows[0].status.status;
 const list=async()=> (await pg.query("select farm_team_name_review_v1() result")).rows[0].result;
 await setUid(actor);assert.equal(await req(),'forbidden');
 await setUid(staff);assert.equal((await list()).status,'forbidden');
 await pg.query("update farm_v2_terrace.team_name_application_control_v1 set qa_actor=$1",[actor]);
 await setUid(actor);assert.equal(await req(),'none');await setUid(staff);assert.equal(await req(),'forbidden');
 const make=(n,decision='reviewed',time='2099-01-01',who=actor,key='reviewed:'+n)=>pg.query(
 'insert into farm_v2_terrace.team_name_requests_v1(id,actor_id,request_id,display_name,decision,reviewer_core_id,reviewed_key,reviewed_expires,decided_at) values($1,$2,$3,$4,$5,$6,$7,$8,now())',
 [tid(n),who,'request'+n,'Display '+n,decision,reviewer,key,time]);
 const publish=async n=>(await pg.query('select farm_v2_terrace.publish_reviewed_team_name_ticket_v1($1) status',[tid(n)])).rows[0].status;
 await make(1);await make(4,'reviewed','2099-01-01',staff);await setUid(staff);assert.equal((await list()).requests.length,1);assert.equal(await publish(1),'published');assert.equal(await publish(1),'already_published');
 await pg.query("insert into farm_v2_terrace.ordinary_team_identity_v1 values('reviewed:1')");assert.equal(await publish(1),'spent_or_taken');
 await pg.query("update farm_v2_terrace.team_name_requests_v1 set decision='expired' where id=$1",[tid(1)]);
 await make(2,'rejected');assert.equal(await publish(2),'not_publishable');
 await make(3,'reviewed','2000-01-01');assert.equal(await publish(3),'not_publishable');
 assert.equal(await publish(4),'forbidden');
 const dump=(await pg.query("select (select count(*)::int from farm_v2_terrace.approved_team_name_v1) approvals,(select count(*)::int from platform.admin_audit_logs) audit,(select metadata->>'attestationRef' from platform.admin_audit_logs) ref")).rows[0];
 assert.deepEqual(dump,{approvals:1,audit:1,ref:'terrace-name-ticket:'+tid(1)});
 const grants=(await pg.query("select bool_or(has_function_privilege(rolname,p.oid,'execute')) allowed from pg_roles cross join pg_proc p where rolname in ('anon','authenticated','service_role','farm_v2_runtime') and p.proname='publish_reviewed_team_name_ticket_v1'")).rows[0];assert.equal(grants.allowed,false);
 console.log('PASS ticket-only publish, derived audit, replay, spent/expired/rejected/self denial, no grants');
} finally {await pg.close();}
