import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
if (!process.argv[2]) throw Error('Supply the installed node_modules path');
const {PGlite}=createRequire(resolve(process.argv[2],'fixture.cjs'))('@electric-sql/pglite');
const pg=new PGlite();
const reviewer='10000000-0000-4000-8000-000000000001', staffAuth='20000000-0000-4000-8000-000000000001';
const actor='30000000-0000-4000-8000-000000000001', plain='40000000-0000-4000-8000-000000000001', review='50000000-0000-4000-8000-000000000001';
try {
  await pg.exec(`
   create schema platform; create schema core; create schema farm_v2_terrace;
   create role anon; create role authenticated; create role service_role; create role farm_v2_runtime;
   create table platform.admin_operators(user_id uuid,status text);
   create table platform.admin_role_assignments(user_id uuid,role text,assigned_at timestamptz,revoked_at timestamptz);
   create table core.users(id uuid,auth_user_id uuid,status text,deleted_at timestamptz);
   create table farm_v2_terrace.approved_team_name_v1(actor_id uuid,display_name text,name_key text,expires_at timestamptz,primary key(actor_id,display_name));
   create table platform.admin_audit_logs(id text primary key,actor_id text,actor_roles jsonb,action text,target_type text,target_id text,result text,occurred_at timestamptz,metadata jsonb,correlation_id text,request_id text,source text,created_at timestamptz);
   insert into core.users values('${reviewer}','${staffAuth}','active',null),('${plain}','${actor}','active',null);
   insert into platform.admin_operators values('${reviewer}','active');
   insert into platform.admin_role_assignments values('${reviewer}','ADMIN',now(),null);`);
  await pg.exec(readFileSync(new URL('../../deploy/farm-v2-api/migrations/terrace-team-name-manual-approval-v1.candidate.sql',import.meta.url),'utf8'));
  const approve=async (who, target, ref, expires='2099-01-01T00:00:00Z') => (await pg.query(
    'select farm_v2_terrace.approve_team_name_manually_v1($1::uuid,$2::uuid,$3,$4,$5::timestamptz,$6::uuid,$7) approved',
    [who,target,'Exact name','moderator-policy-key',expires,review,ref])).rows[0].approved;
  assert.equal(await approve(plain,actor,'qa-ticket'),false);
  assert.equal(await approve(reviewer,staffAuth,'qa-ticket'),false);
  assert.equal(await approve(reviewer,actor,null),false);
  assert.equal(await approve(reviewer,actor,'invalid ticket'),false);
  assert.equal(await approve(reviewer,actor,'qa-ticket','2000-01-01T00:00:00Z'),false);
  assert.equal(await approve(reviewer,actor,'qa-ticket'),true);
  assert.equal(await approve(reviewer,actor,'replay'),false);
  const {rows}=await pg.query("select actor_id,actor_roles,metadata from platform.admin_audit_logs");
  assert.equal(rows.length,1);assert.equal(rows[0].actor_id,'postgres');assert.deepEqual(rows[0].actor_roles,[]);
  assert.equal(rows[0].metadata.databaseOperator,'postgres');assert.equal(rows[0].metadata.moderatorId,reviewer);
  assert.deepEqual(rows[0].metadata.moderatorRoles,['ADMIN']);assert.equal(rows[0].metadata.attestationRef,'qa-ticket');
  const acl=(await pg.query("select bool_or(has_function_privilege(rolname,p.oid,'execute')) allowed from pg_roles cross join pg_proc p where rolname in ('anon','authenticated','service_role','farm_v2_runtime') and p.proname='approve_team_name_manually_v1'")).rows[0];
  assert.equal(acl.allowed,false);
  console.log('PASS manual approval, distinct audit identities, required staff reference, role denial and replay');
} finally { await pg.close(); }
