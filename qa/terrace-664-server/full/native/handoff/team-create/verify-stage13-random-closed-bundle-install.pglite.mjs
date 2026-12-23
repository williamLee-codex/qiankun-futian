import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');const [actor,captain,member,team,op,attempt]=[1,2,3,4,5,6].map(id),week='2026-12-21',term='2026-12-21 00:00:00Z';
const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const helper=readFileSync(new URL('./verify-random-dual-db-seat-diff.pglite.mjs',import.meta.url),'utf8').match(/await db\.exec\(`([\s\S]+?)\x60\)/)[1];
const fixture=helper.replace(/\$\{(\w+)\}/g,(_,k)=>({actor,captain,member,team,op,week,term}[k])).replace('request_id text,lane smallint);',"request_id text,lane smallint,seat_no smallint,admission_kind text CHECK(admission_kind IN ('direct_join','ordinary_create')),UNIQUE(actor_id,request_id));").replace('VALUES(true,true);','VALUES(true,false);');

const one=async(sql,values=[]) => (await db.query(sql,values)).rows[0]?.result;
const call=async(actorId=actor,attemptId=attempt,request='same-db-1')=>{await db.exec('set session authorization farm_v2_runtime');try{return await one("select farm_v2_terrace.match_native_colocated_team_v1($1,$2,$3,$4) result",[actorId,attemptId,request,week]);}finally{await db.exec('set session authorization postgres');}};
const snap=async()=> (await db.query(`select (select count(*)::int from farm_v2_terrace.team_seats_v1 where occupant_id='${actor}') seats,(select count(*)::int from public.platform_friendships) friends,(select count(*)::int from farm_terrace_random_friend.receipt) core_receipts,(select count(*)::int from farm_v2_terrace.random_recovery_v1) farm_receipts`)).rows[0];
try{
 await db.exec(fixture.replace(/ CREATE TABLE farm_v2_terrace.random_opt_in[^;]+;/g,'').replace(/ INSERT INTO farm_v2_terrace.random_opt_in[^;]+;/g,''));
 // Capacity is deliberately a fixture, NOT the canonical Core capacity proof.
 // The already verified Core and Farm provider bodies run unchanged. Only the
 // new co-located all-or-nothing adapter, exact permit and lost retry is tested.
 await db.exec(`CREATE TABLE public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,blocked_by_user_id uuid,created_at timestamptz,updated_at timestamptz,PRIMARY KEY(user_a_id,user_b_id));
 CREATE TABLE public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text);
 CREATE TABLE public.farm_v2_paid_operations(id uuid,user_id uuid,request_id text,action text,state text);
 CREATE TABLE public.capacity_fixture(full_ boolean); INSERT INTO public.capacity_fixture VALUES(true);
 CREATE FUNCTION public.farm_v2_friend_capacity(uuid) RETURNS integer LANGUAGE sql AS 'SELECT 30';
 CREATE FUNCTION public.farm_v2_assert_friend_capacity(uuid,uuid) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF (SELECT full_ FROM public.capacity_fixture) THEN RAISE EXCEPTION 'FRIEND_CAPACITY_FULL'; END IF; END$$;`);

 await db.exec("SELECT set_config('farm_v2.terrace_core_assert_source_sha256',encode(sha256(convert_to(pg_get_functiondef('public.farm_v2_assert_friend_capacity(uuid,uuid)'::regprocedure),'UTF8')),'hex'),false);SELECT set_config('farm_v2.terrace_core_capacity_source_sha256',encode(sha256(convert_to(pg_get_functiondef('public.farm_v2_friend_capacity(uuid)'::regprocedure),'UTF8')),'hex'),false)");
 const bundle=read('terrace-stage13-random-colocated-closed-bundle.candidate.sql');
 assert.equal((await db.query('select current_database() db')).rows[0].db,'template1');
 await assert.rejects(()=>db.exec(bundle),/TERRACE_RANDOM_FORMAL_CATALOG_ATTESTATION_REQUIRED/);
 await db.exec('ROLLBACK');
 // PGlite uses template1: adapt only the target database name, leave every authority/pin/ACL/gate check intact.
 await db.exec(bundle.replace("current_database()<>'postgres'","current_database()<>'template1'"));
 assert.equal((await db.query('select enabled from farm_v2_terrace.random_colocated_gate_v1')).rows[0].enabled,false);
 assert.equal((await db.query('select enabled from farm_terrace_random_friend.gate')).rows[0].enabled,false);
 assert.equal((await db.query('select count(*)::int n from farm_terrace_random_friend.receipt')).rows[0].n,0);
 console.log('STAGE13_RANDOM_CLOSED_BUNDLE_INSTALL_PASS');
}finally{await db.close();}
