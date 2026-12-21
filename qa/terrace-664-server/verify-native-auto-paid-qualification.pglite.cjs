const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);const read=p=>fs.readFileSync(p,'utf8');
const c='docs/sql/candidates/',m='artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/';
const catalog = read(c+'terrace-native-auto-paid-qualification.candidate.sql');
(async()=>{const d=new PGlite();try{
 const stubSchema="create schema auth;create schema core; create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz); create table core.users(id uuid primary key, auth_user_id uuid,status text,deleted_at timestamptz);create table core.wallets(id uuid primary key,user_id uuid);create table core.wallet_ledgers(id uuid primary key default gen_random_uuid(),wallet_id uuid,currency_type text,entry_type text,amount bigint);";
 const ent=read(c+'0017_farm_v2_terrace_auto_hunt_purchase.candidate.sql').match(/CREATE TABLE farm_v2_terrace\.auto_hunt_entitlement_v1[\s\S]*?\n\);/)[0];
 const d19=read(c+'0019_farm_v2_terrace_native_auto_hunt_opt_in.candidate.sql');
 const gateAndChoice=d19.slice(d19.indexOf('CREATE TABLE farm_v2_terrace.auto_hunt_run_control_v1'),d19.indexOf('CREATE TABLE farm_v2_terrace.auto_hunt_opt_in_receipt_v1'));
 const active=read(m+'0126_farm_v2_account_revocation.sql').match(/CREATE OR REPLACE FUNCTION public\.farm_v2_identity_active[\s\S]*?\$fn\$;/)[0];
 const walletLedger=read(m+'0019_create_core_wallet_runtime.sql').match(/CREATE TABLE IF NOT EXISTS public\.core_wallets[\s\S]*?(?=CREATE INDEX)/)[0];
 await d.exec('create role anon;create role authenticated;create role farm_v2_runtime;create role service_role;'+stubSchema+walletLedger+active+
 read(m+'0125_farm_v2_paid_auth_identity.sql')+
 ['grid-read','team-seats','live-counters'].map(n=>read('deploy/farm-v2-api/migrations/terrace-'+n+'-v1-up.sql')).join('\n')+ent+gateAndChoice+catalog);
 await d.exec(`
 DO $test$
 DECLARE a uuid:='a1111111-1111-4111-8111-111111111111'; t uuid:='a2222222-2222-4222-8222-222222222222'; u uuid:=gen_random_uuid(); cw uuid:=gen_random_uuid();
 w date; y date; frozen timestamptz:=clock_timestamp(); pw uuid; charge uuid; result jsonb;
 BEGIN
 SELECT week,day INTO w,y FROM farm_v2_terrace.live_clock_v1(frozen);
 INSERT INTO auth.users(id) VALUES(a);
 INSERT INTO core.users VALUES(u,a,'active',NULL);
 INSERT INTO core.wallets VALUES(cw,u);
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount) VALUES
 (cw,'paid_crystal','credit',1100),(cw,'paid_crystal','refund',101),(cw,'paid_crystal','debit',300),(cw,'free_crystal','credit',9999);
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t,1,a,1,frozen);
 IF farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(a,t,w,y,frozen)->>'status'<>'disabled'
 THEN RAISE EXCEPTION 'closed config escaped'; END IF;
 UPDATE farm_v2_terrace.auto_hunt_run_control_v1 SET enabled=true;
 IF farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(a,t,w,y,frozen)->>'status'<>'not_entitled'
 THEN RAISE EXCEPTION 'absent purchase escaped'; END IF;
 INSERT INTO public.core_wallets(owner_id) VALUES(a) RETURNING id INTO pw;
 INSERT INTO public.core_wallet_ledger(wallet_id,owner_id,amount,currency,direction,idempotency_key,reason,reference_id,reference_type)
 VALUES(pw,a,49,'crystal','debit','fixture-match','farm_terrace_auto_hunt_purchase','terrace-auto-hunt-v1','farm_terrace_auto_hunt_purchase') RETURNING id INTO charge;
 INSERT INTO farm_v2_terrace.auto_hunt_entitlement_v1(actor_id,crystal_transaction_id) VALUES(a,charge);
 INSERT INTO farm_v2_terrace.auto_hunt_team_opt_in_v1 VALUES(w,t,a,frozen,true,1);
 result:=farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(a,t,w,y,frozen);
 IF result IS DISTINCT FROM '{"status":"ok","qualification":999}'::jsonb THEN RAISE EXCEPTION 'wrong exact qualification %',result; END IF;
 IF farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(a,t,w,y+1,frozen)->>'status'<>'unconfirmed'
 OR farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(a,t,w,y,frozen+interval '1 microsecond')->>'status'<>'unconfirmed'
 THEN RAISE EXCEPTION 'scope replay escaped'; END IF;
 UPDATE farm_v2_terrace.auto_hunt_team_opt_in_v1 SET enabled=false;
 IF farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(a,t,w,y,frozen)->>'status'<>'not_enabled'
 THEN RAISE EXCEPTION 'opt out escaped'; END IF;
 END $test$;
 `);
 const acl=await d.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(uuid,uuid,date,date,timestamptz)','EXECUTE') as allowed");
 assert.equal(acl.rows[0].allowed,false);assert.match(catalog,/pg_try_advisory_xact_lock/);
 console.log('AUTO_PAID_QUALIFICATION_EXACT_CORE_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
