const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
const read=p=>fs.readFileSync(p,'utf8');
const original=read('artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0127_farm_v2_paid_operation_authority.sql');
const ddl=original.slice(original.indexOf('CREATE TABLE public.farm_v2_paid_operations'),original.indexOf('CREATE OR REPLACE FUNCTION'));
(async()=>{const d=new PGlite();try{
 await d.exec('create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema farm_v2_terrace;create schema auth;create table auth.users(id uuid primary key);'+
 read('lib/db/migrations/0001_farm_v2_authority_reconciliation.sql')+ddl+
 read('docs/sql/candidates/terrace-native-primary-core-permit.candidate.sql'));
 const a='a1111111-1111-4111-8111-111111111111', o='a2222222-2222-4222-8222-222222222222';
 await d.query('insert into auth.users values($1)',[a]);
 await d.query("insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) values($1,$2,'tap-1','POST:/farm/v2/terrace/grid/tap','OPEN')",[o,a]);
 const permit=(key='tap-1',actor=a,id=o)=>d.query('select farm_v2_terrace.lock_primary_core_paid_permit_v1($1,$2,$3) q',[actor,key,id]);
 await assert.rejects(permit(),/PERMIT_UNVERIFIED/);
 await d.query("insert into public.farm_v2_paid_operations(id,user_id,request_id,action,qualification,state) values($1,$2,'tap-1','OTHER',999,'OPEN')",[o,a]);
 await assert.rejects(permit(),/PERMIT_UNVERIFIED/);
 await d.query("update public.farm_v2_paid_operations set action='POST:/farm/v2/terrace/grid/tap'");
 assert.equal(Number((await permit()).rows[0].q),999);
 await assert.rejects(permit('wrong'),/PERMIT_UNVERIFIED/);
 await d.query("update public.farm_v2_paid_operations set state='SETTLED'");
 await assert.rejects(permit(),/PERMIT_UNVERIFIED/);
 await d.query("update public.farm_v2_paid_operations set state='OPEN'");
 await d.query("update public.farm_v2_authorization_attempt set state='FENCED'");
 await assert.rejects(permit(),/PERMIT_UNVERIFIED/);
 const acl=await d.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.lock_primary_core_paid_permit_v1(uuid,text,uuid)','EXECUTE') allowed");
 assert.equal(acl.rows[0].allowed,false);console.log('EXACT_CORE_AND_FARM_OPEN_TAP_PERMIT_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
