const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
const read=p=>fs.readFileSync(p,'utf8');
const c='docs/sql/candidates/',m='artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/';
(async()=>{const d=new PGlite();try{
 const core=read(m+'0127_farm_v2_paid_operation_authority.sql');
 const identity=read(m+'0126_farm_v2_account_revocation.sql').match(/CREATE OR REPLACE FUNCTION public\.farm_v2_identity_active[\s\S]*?\$fn\$;/)[0];
 const shared=read(c+'terrace-shared-primary-entry.candidate.sql');
 const gate=shared.match(/CREATE TABLE farm_v2_terrace\.manual_primary_control_v1[\s\S]*?INSERT INTO farm_v2_terrace\.manual_primary_control_v1\(singleton\) VALUES\(true\);/)[0];
 const wrapper=shared.match(/CREATE FUNCTION farm_v2_terrace\.commit_primary_manual_attempt_v1\([\s\S]*?END \$manual\$;/)[0];
 const migrations=['grid-read','team-seats','live-counters','private-tap-lock','mutation-receipts','personal-score-receipts','clock-safe-tap','private-primary-tap'].map(n=>read('deploy/farm-v2-api/migrations/terrace-'+n+'-v1-up.sql')).join('\n');
 await d.exec("create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema auth;create schema core;create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz);create table core.users(auth_user_id uuid,status text,deleted_at timestamptz);"+
 core.slice(core.indexOf('CREATE TABLE'),core.indexOf('CREATE OR REPLACE FUNCTION'))+identity+
 read('lib/db/migrations/0001_farm_v2_authority_reconciliation.sql')+migrations+gate+wrapper+
 read(c+'terrace-native-primary-core-permit.candidate.sql')+read(c+'terrace-native-manual-runtime-grant.candidate.sql'));
 const args='uuid,uuid,text,uuid,date,smallint,smallint',fn='farm_v2_terrace.commit_primary_manual_attempt_v1('+args+')';
 const a='a1111111-1111-4111-8111-111111111111',b='a4444444-4444-4444-8444-444444444444',o='a2222222-2222-4222-8222-222222222222',t='a3333333-3333-4333-8333-333333333333';
 await d.query('insert into auth.users(id) values($1),($2)',[a,b]);
 await d.query("insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) values($1,$2,'tap-a','POST:/farm/v2/terrace/grid/tap','OPEN')",[o,a]);
 const call=async(actor=a,key='tap-a')=>(await d.query('select farm_v2_terrace.commit_primary_manual_attempt_v1($1,$2,$3,$4,$5,1::smallint,0::smallint) r',[actor,o,key,t,'2026-12-14'])).rows[0].r;
 const asRuntime=async cb=>{await d.exec('begin; set local session authorization farm_v2_runtime');try{return await cb()}finally{await d.exec('rollback; set session authorization postgres')}};
 assert.deepEqual(await asRuntime(()=>call()),{status:'closed'});
 await d.exec('update farm_v2_terrace.manual_primary_control_v1 set enabled=true');
 await assert.rejects(asRuntime(()=>call()),/TERRACE_CORE_PAID_PERMIT_UNVERIFIED/);
 await d.query("insert into public.farm_v2_paid_operations(id,user_id,request_id,action,qualification,state) values($1,$2,'tap-a','POST:/farm/v2/terrace/grid/tap',0,'OPEN')",[o,a]);
 assert.deepEqual(await asRuntime(()=>call(b)),{status:'identity_required'});
 assert.deepEqual(await asRuntime(()=>call(a,'wrong')),{status:'identity_required'});
 assert.deepEqual(await asRuntime(()=>call(a,'auto-hunt:v1:private')),{status:'identity_required'});
 await d.exec("update public.farm_v2_paid_operations set state='SETTLED'");
 await assert.rejects(asRuntime(()=>call()),/TERRACE_CORE_PAID_PERMIT_UNVERIFIED/);
 const acl=(await d.query("select has_function_privilege('farm_v2_runtime',$1,'EXECUTE') wrapper,has_function_privilege('anon',$1,'EXECUTE') anon,has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)','EXECUTE') raw, (select count(*)::int from farm_v2_terrace.mutation_receipts_v1) receipts",[fn])).rows[0];
 assert.deepEqual(acl,{wrapper:true,anon:false,raw:false,receipts:0});
 console.log('NATIVE_MANUAL_CURATED_RUNTIME_WRAPPER_CLOSED_AND_SCOPE_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message,e.where,e.query);process.exitCode=1});
