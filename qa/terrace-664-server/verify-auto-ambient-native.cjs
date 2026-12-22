'use strict';
const fs=require('fs'),cp=require('child_process'),assert=require('assert/strict'),path=require('path');
const root=path.resolve(process.argv[2]||path.join(__dirname,'../..')),out=path.join(root,'docs/sql/candidates'),{PGlite}=require(process.env.LOCAL_PGLITE_CJS);
const source=fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-explicit-event-forward-closed.candidate.sql'),'utf8');
const slice=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i);assert(i>=0&&j>i);return source.slice(i,j)};
const sql=n=>fs.readFileSync(path.join(root,'docs/sql/candidates',n),'utf8');
const receipt=cp.execFileSync('git',['-C',root,'show','a1c9a92b:deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql'],{encoding:'utf8',env:{...process.env,GIT_NO_LAZY_FETCH:'1'}});
(async()=>{const db=new PGlite();const rows=(s,v=[])=>db.query(s,v).then(r=>r.rows);const scalar=async(s,v=[])=>Object.values((await rows(s,v))[0])[0];try{
 // Minimal disposable authority fixtures. Actual interaction ledger DDL, actual
 // native writer, actual daily chance table, exact receipt functions and paid
 // qualification are unchanged production candidate SQL. No old gameplay
 // or payout tests are repeated; force "none" receipts only in this focused test.
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE ROLE farm_v2_runtime;
 CREATE SCHEMA farm_v2_terrace; CREATE SCHEMA core;
 CREATE TABLE core.users(auth_user_id uuid PRIMARY KEY,status text,deleted_at timestamptz);
 CREATE FUNCTION public.farm_v2_identity_active(uuid) RETURNS bool LANGUAGE sql STABLE AS 'select exists(select from core.users where auth_user_id=$1 and status=''active'' and deleted_at is null)';
 CREATE FUNCTION public.farm_v2_effective_paid_crystals(uuid) RETURNS bigint LANGUAGE sql STABLE AS 'select 0::bigint';
 CREATE FUNCTION public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz) RETURNS jsonb LANGUAGE sql STABLE AS 'select ''{"dao_wheel":false}''::jsonb';
 CREATE FUNCTION farm_v2_terrace.live_clock_v1(timestamptz) RETURNS TABLE(week date,day date,weekly_closed bool) LANGUAGE sql IMMUTABLE STRICT AS 'select date_trunc(''week'',($1 at time zone ''Asia/Taipei'')::date)::date,($1 at time zone ''Asia/Taipei'')::date,false';
 CREATE TABLE farm_v2_terrace.team_weeks_v1(week date,team_id uuid,PRIMARY KEY(week,team_id));
 CREATE TABLE farm_v2_terrace.team_seats_v1(week date,team_id uuid,occupant_id uuid,seated_at timestamptz,PRIMARY KEY(week,team_id,occupant_id));
 CREATE TABLE farm_v2_terrace.live_tiles_v1(week date,team_id uuid,layer_no smallint,barrier int);
 CREATE TABLE farm_v2_terrace.native_mark_effects_v1(actor_id uuid,request_key text,week date,team_id uuid,joined_at timestamptz,talisman text,remaining int,activated_at timestamptz,PRIMARY KEY(actor_id,request_key));
 CREATE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'IMMUTABLE';END $$;
 CREATE TABLE farm_v2_terrace.auto_hunt_run_control_v1(singleton bool PRIMARY KEY,enabled bool);
 CREATE TABLE farm_v2_terrace.auto_hunt_entitlement_v1(actor_id uuid PRIMARY KEY);
 CREATE TABLE farm_v2_terrace.auto_hunt_team_opt_in_v1(week date,team_id uuid,actor_id uuid,seated_at timestamptz,enabled bool,PRIMARY KEY(week,team_id,actor_id));
 INSERT INTO farm_v2_terrace.auto_hunt_run_control_v1 VALUES(true,true);
 `);
 await db.exec(receipt);
 await db.exec(slice('CREATE TABLE farm_v2_terrace.native_event_control_v1(', 'CREATE FUNCTION farm_v2_terrace.native_daily_event_ticket_v1('));
 await db.exec(slice('CREATE FUNCTION farm_v2_terrace.native_daily_event_ticket_v1(', 'CREATE FUNCTION farm_v2_terrace.native_event_outcome_code_v2('));
 await db.exec(slice('CREATE FUNCTION farm_v2_terrace.commit_native_event_interaction_v1(', 'REVOKE ALL ON FUNCTION farm_v2_terrace.native_daily_event_ticket_v1'));
 await db.exec(fs.readFileSync(path.join(root,'qa/terrace-fixed-preview/auto-hunt-daily-clock.sql'),'utf8'));
 await db.exec(sql('terrace-native-auto-paid-qualification.candidate.sql'));
 for(const name of ['terrace-native-auto-interaction-plan-gate.candidate.sql','terrace-native-auto-interaction-batch.candidate.sql']) await db.exec(fs.readFileSync(path.join(out,name),'utf8'));
 await db.exec('UPDATE farm_v2_terrace.native_event_control_v1 SET enabled=true');
 const c=(await rows('SELECT week::text,day::text,reached FROM farm_v2_terrace.auto_hunt_daily_clock_v1(clock_timestamp())'))[0];assert.equal(c.reached,true);
 const a='a1111111-1111-4111-8111-111111111111',b='b1111111-1111-4111-8111-111111111111',teams=[1,2,3].map(i=>'c1111111-1111-4111-8111-11111111111'+i),t=teams[0],week=c.week,day=c.day;
 for(const u of [a,b]){await db.query("INSERT INTO core.users VALUES($1,'active',null);",[u]);await db.query('INSERT INTO farm_v2_terrace.auto_hunt_entitlement_v1 VALUES($1)',[u]);}
 for(const team of teams){await db.query('INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES($1,$2)',[week,team]);await db.query('INSERT INTO farm_v2_terrace.live_tiles_v1 SELECT $1,$2,1,100 FROM generate_series(1,664)',[week,team]);for(const u of [a,b]){await db.query('INSERT INTO farm_v2_terrace.team_seats_v1 VALUES($1,$2,$3,clock_timestamp()-interval \'1 day\')',[week,team,u]);await db.query('INSERT INTO farm_v2_terrace.auto_hunt_team_opt_in_v1 SELECT week,team_id,occupant_id,seated_at,true FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=($1,$2,$3)',[week,team,u]);}}
 const setSeed=seed=>db.query('SELECT setseed($1)',[seed]);
 let manualSeed;for(let i=0;i<80;i++){const seed=-1+i/40;await setSeed(seed);if(await scalar('SELECT random()')<.7){manualSeed=seed;break;}}assert.notEqual(manualSeed,undefined);
 const manual=async(u,team,ambient,key)=>{await setSeed(manualSeed);const r=await scalar('SELECT farm_v2_terrace.commit_native_event_interaction_v1($1,$2,$3,$4,1::smallint,$5)',[u,key,team,week,ambient]);assert.equal(r.status,'none');return r;};
 await manual(a,t,'ambient-01','manual-a-main');
 await manual(b,t,'ambient-02','manual-b-main');
 for(const team of teams.slice(1))for(const i of [1,2,3])await manual(a,team,'ambient-0'+i,'manual-a-'+team+'-'+i);
 const plan=(u,team=t)=>scalar('SELECT farm_v2_terrace.read_native_auto_interaction_plan_v1($1,$2,$3,$4)',[u,team,week,day]);
 const batch=(u,team=t)=>scalar('SELECT farm_v2_terrace.commit_paid_auto_interaction_batch_v1($1,$2,$3,$4)',[u,team,week,day]);
 const seen=new Set();let observedOther=false;for(let i=0;i<60;i++){await setSeed(-1+i/30);const p=await plan(a);assert.equal(p.length,2);assert.equal(new Set(p).size,2);assert(!p.includes('ambient-01'));seen.add(p[0]);observedOther||=p.includes('ambient-02');}assert.equal(seen.size,5);assert(observedOther);
 // Pick fixture seeds for native "none" only, leaving the existing ticket
 // function unchanged. Each plan call consumes the same candidate draws as batch.
 async function seedForNone(u,remaining){for(let i=0;i<100;i++){const seed=-1+2*i/100;await setSeed(seed);const p=await plan(u);assert.equal(p.length,remaining);const samples=await rows('SELECT random() n FROM generate_series(1,$1)',[remaining]);if(samples.every(x=>x.n<.7))return seed;}assert.fail('no fixture seed');}
 const seed=await seedForNone(a,2);await setSeed(seed);const expected=await plan(a);await setSeed(seed);assert.deepEqual(await batch(a),{status:'ok',initial_remaining:2,applied:2});
 const aa=await rows('SELECT ambient,request_key,tier FROM farm_v2_terrace.native_event_interactions_v1 WHERE actor_id=$1 AND team_id=$2 ORDER BY request_key',[a,t]);assert.equal(aa.length,3);assert.equal(new Set(aa.map(x=>x.ambient)).size,3);assert.deepEqual(aa.filter(x=>x.request_key.startsWith('auto-event')).map(x=>x.ambient),expected);assert(aa.every(x=>x.tier==='none'));
 assert.deepEqual(await batch(a),{status:'ok',initial_remaining:0,applied:0});assert.deepEqual(await plan(a),[]);assert.equal(await scalar('SELECT count(*)::int FROM farm_v2_terrace.native_event_interactions_v1 WHERE actor_id=$1',[a]),9);assert.equal(await scalar("SELECT count(*)::int FROM farm_v2_terrace.mutation_receipts_v1 WHERE actor_id=$1 AND operation='event'",[a]),9);
 const bp=await plan(b);assert.equal(bp.length,2);assert(!bp.includes('ambient-02'));const bs=await seedForNone(b,2);await setSeed(bs);assert.deepEqual(await batch(b),{status:'ok',initial_remaining:2,applied:2});assert.equal(await scalar('SELECT count(distinct ambient)::int FROM farm_v2_terrace.native_event_interactions_v1 WHERE actor_id=$1 AND team_id=$2',[b,t]),3);
 assert.equal(await scalar('SELECT farm_v2_terrace.read_native_auto_interaction_plan_v1($1,$2,$3,$4::date-1)',[a,t,week,day]),null);
 const denied=await rows("SELECT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_auto_interaction_plan_v1(uuid,uuid,date,date)','EXECUTE') p,has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_paid_auto_interaction_batch_v1(uuid,uuid,date,date)','EXECUTE') b");assert.deepEqual(denied,[{p:false,b:false}]);
 console.log('AUTO_AMBIENT_NATIVE_DIFF_PASS',{firstChoiceAllFive:seen.size,manualExclusion:true,otherActorIndependent:true,actorCrossTeamTotal:9,replayEmpty:true,realNativeReceipts:12,wrongDayClosed:true,privateAcl:true,fixtureOnlyNone:true});
 }finally{await db.close()}})().catch(e=>{console.error(e.code??'error',e.message);process.exitCode=1});
