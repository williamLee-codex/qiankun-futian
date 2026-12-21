const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
const read=p=>fs.readFileSync(p,'utf8');
(async()=>{const d=new PGlite();try{
 const resolver=read('docs/sql/candidates/terrace-native-primary-effect-resolver.candidate.sql');
 const writer=read('deploy/farm-v2-api/migrations/terrace-private-primary-tap-v1-up.sql');
 assert.match(writer, /\(p_key LIKE 'auto-hunt:v1:%'\)<>p_auto/);
 assert.match(resolver, /eventSettled',true,'event',NULL/);
 assert.doesNotMatch(resolver,/native_event_interactions|credit_native_event|native_daily_event_ticket/);
 await d.exec('create schema farm_v2_terrace;create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;'+resolver);
 const query="select farm_v2_terrace.resolve_primary_tap_commit_authority_v1('a1111111-1111-4111-8111-111111111111','valid-request','a2222222-2222-4222-8222-222222222222','2026-12-14',1::smallint,0::smallint,'mark','2026-12-14 08:01+08')";
 await assert.rejects(d.exec(query), /TERRACE_PRIMARY_EFFECT_SOURCE_UNVERIFIED/);
 const acl=await d.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamptz)','EXECUTE') allowed");
 assert.equal(acl.rows[0].allowed,false); console.log('NATIVE_PRIMARY_EFFECT_RESOLVER_FAILS_CLOSED_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
