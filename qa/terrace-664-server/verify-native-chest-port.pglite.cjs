'use strict';
const fs=require('node:fs'),cp=require('node:child_process'),assert=require('node:assert/strict'),path=require('node:path');
const {PGlite}=require(process.argv[2]);const root=process.argv[3];const read=(p,v='8b91079e')=>cp.execFileSync('git',['show',v+':'+p],{cwd:root,encoding:'utf8'});const old=p=>read(p,'a1c9a92b');const migration=(x,v='8b91079e')=>read('deploy/farm-v2-api/migrations/terrace-'+x+'-v1-up.sql',v);const m='artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/';const between=(s,from,to)=>s.slice(s.indexOf(from),s.indexOf(to));const excerpt=(s,pattern)=>s.match(pattern)?.[0]??assert.fail('exact source missing');
(async()=>{const d=new PGlite();try{
 const authDDL="create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema auth;create schema core;create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz);create function auth.uid() returns uuid language sql as 'select null::uuid';create table core.users(id uuid primary key,auth_user_id uuid,status text,deleted_at timestamptz);";
 const wallet=read(m+'0019_create_core_wallet_runtime.sql'),corePermit=read(m+'0127_farm_v2_paid_operation_authority.sql');const identity=excerpt(read(m+'0126_farm_v2_account_revocation.sql'),/CREATE OR REPLACE FUNCTION public\.farm_v2_identity_active[\s\S]*?\$fn\$;/);const verified=excerpt(read('artifacts/api-server/docs/sql/farm-v2-signin-production-install.sql'),/CREATE FUNCTION public\.farm_v2_resolve_verified_wallet_owner[\s\S]*?END; \$\$;/);const consumables=read('lib/db/migrations/0014_farm_v2_production_incremental.sql');const consumableDDL=['balances','ledger'].map(n=>excerpt(consumables,new RegExp('create table if not exists public[.]farm_v2_consumable_'+n+'[(][\\s\\S]*?\\n[)];','i'))).join('');const relationDDL="create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,blocked_by_user_id uuid,primary key(user_a_id,user_b_id));";const baseline=read('lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql'),fruit=read('lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql');
 await d.exec(authDDL+wallet+between(corePermit,'CREATE TABLE public.farm_v2_paid_operations','CREATE OR REPLACE FUNCTION')+identity+read('lib/db/migrations/0001_farm_v2_authority_reconciliation.sql')+read('lib/db/migrations/0002_farm_v2_game_baseline.sql')+verified+relationDDL+consumableDDL+excerpt(fruit,/CREATE TABLE IF NOT EXISTS public\.farm_v2_terrace_fruit_grants[\s\S]*?\n\);/)+between(baseline,'CREATE TABLE','CREATE OR REPLACE FUNCTION')+old('lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql'));
 for(const x of ['grid-read','team-seats','live-counters','private-tap-lock','mutation-receipts','personal-score-receipts','clock-safe-tap'])await d.exec(migration(x));
 for(const x of ['break-week-snapshot','seat-mark-law','private-gonggong','private-layer-fruit'])await d.exec(migration(x,'a1c9a92'));
 await d.exec(migration('private-mark-effects'));await d.exec(old('lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql'));await d.exec(migration('sealed-team-grid','a1c9a92'));
 await d.exec(fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-manual-release-closed-bundle.candidate.sql'),'utf8'));

 // Install only the previously reviewed missing prerequisites on the same closed candidate.
 const event=read('docs/sql/candidates/terrace-explicit-event-forward-closed.candidate.sql','eb5adf39');
 await d.exec(event);
 const sig='farm_v2_terrace.find_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb)';
 const receiptDef=async()=>(await d.query('select pg_get_functiondef($1::regprocedure) d',[sig])).rows[0].d;
 const before=await receiptDef();
 const bag=fs.readFileSync(path.join(root,'deploy/farm-v2-api/migrations/terrace-native-talisman-bag-v1-up.sql'),'utf8');
 const rank=fs.readFileSync(path.join(root,'artifacts/api-server/docs/sql/farm-v2-terrace-rank-publication-private.sql'),'utf8');
 const delivery=fs.readFileSync(path.join(root,'deploy/farm-v2-api/migrations/terrace-native-chest-delivery-v1-up.sql'),'utf8');
 const oldFixture=read('qa/terrace-shops/terrace-native-chest.test.sql','41718de7');
 await d.exec(oldFixture.slice(oldFixture.indexOf('ALTER TABLE'),oldFixture.indexOf('CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner')));
 // The existing fixture already added the grants definition; add exact catalog and order prerequisite tables only.
 await d.exec(excerpt(fruit,/CREATE TABLE IF NOT EXISTS public\.farm_v2_terrace_fruit_catalog[\s\S]*?\n\);/)+excerpt(fruit,/CREATE TABLE IF NOT EXISTS public\.farm_v2_terrace_fruit_orders[\s\S]*?\n\);/));
 await d.exec(bag);
 await d.exec('BEGIN;'+rank+'COMMIT;');
 await d.exec(delivery);
 assert.equal(await receiptDef(),before,'native event replay authority unchanged');
 const flags=(await d.query("select (select not enabled from farm_v2_terrace_chest_delivery.native_gate_v1) closed_chest,(select not enabled from farm_v2_terrace.native_event_control_v1) closed_event")).rows[0];
 assert.deepEqual(flags,{closed_chest:true,closed_event:true});
 const source=fs.readFileSync(path.join(root,'artifacts/api-server/src/routes/farm-v2-terrace-chest.ts'),'utf8');
 const check=source.match(/const checkNative=`([\s\S]+?)`;/)?.[1];
 assert.ok(check);
 await d.exec('set session authorization farm_v2_runtime');
 const s=(await d.query(check,['farm_v2_terrace_chest_delivery.read_mine(uuid)','farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)'])).rows[0];
 assert.equal(s.ready,true,'actual native catalog attestation');
 const noRank=(await d.query("select not has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE') and not has_function_privilege(current_user,p.oid,'EXECUTE') safe from pg_namespace n join pg_class c on c.relnamespace=n.oid join pg_proc p on p.pronamespace=n.oid where n.nspname='farm_v2_terrace_sealed_private' and c.relname='rank_receipt' and p.proname='seal_published_rank'")).rows[0];
 assert.equal(noRank.safe,true);
 const closed=(await d.query("select farm_v2_terrace_chest_delivery.read_mine('a1111111-1111-4111-8111-111111111111'::uuid) v")).rows[0].v;
 assert.deepEqual(closed,{status:'unavailable'});
 await d.exec('set session authorization postgres');
 const count=(await d.query('select count(*)::int n from terrace_chest.native_open_events')).rows[0].n;
 assert.equal(count,0);
 console.log('NATIVE_CHEST_PORT_CATALOG_PASS',{flags,attested:s.ready,eventReceiptUnchanged:true,rankRuntimeDenied:noRank.safe,openEvents:count});
 }finally{await d.close()}})().catch(e=>{console.error(e.code??'error',e.message);process.exitCode=1});
