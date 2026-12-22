const assert=require('node:assert/strict'), {readFileSync}=require('node:fs'), {PGlite}=require(process.argv[2]);
(async()=>{const db=new PGlite();try{
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE farm_v2_runtime;
CREATE SCHEMA farm_v2_terrace;
CREATE TABLE farm_v2_terrace.auto_hunt_run_control_v1(singleton bool,enabled bool);
INSERT INTO farm_v2_terrace.auto_hunt_run_control_v1 VALUES(true,false);
CREATE TABLE public.fixture(actor_id uuid PRIMARY KEY, done bool DEFAULT false,taps int DEFAULT 0,events int DEFAULT 0,entitlement int DEFAULT 1,reject_event bool DEFAULT false,replay_tap bool DEFAULT false);
INSERT INTO public.fixture(actor_id,reject_event) VALUES('00000000-0000-4000-8000-000000000001',false),('00000000-0000-4000-8000-000000000002',true);
CREATE FUNCTION farm_v2_terrace.auto_hunt_daily_clock_v1(timestamptz)
RETURNS TABLE(week date,day date,reached bool) LANGUAGE sql AS $$SELECT date '2026-12-21',date '2026-12-22',true$$;
CREATE FUNCTION farm_v2_terrace.read_due_native_auto_pending_taps_v1(timestamptz,uuid,uuid,integer)
RETURNS TABLE(week date,day date,team_id uuid,actor_id uuid,seated_at timestamptz,opt_in_revision int)
LANGUAGE sql AS $$SELECT date '2026-12-21',date '2026-12-22','00000000-0000-4000-8000-00000000000a'::uuid,actor_id,now(),1 FROM public.fixture WHERE NOT done ORDER BY actor_id LIMIT $4$$;
CREATE FUNCTION farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(p_actor uuid,p_team uuid,p_week date,p_day date,p_seated_at timestamptz)
RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('status',CASE WHEN EXISTS(SELECT FROM public.fixture WHERE actor_id=p_actor AND entitlement=1) THEN 'ok' ELSE 'not_entitled' END)$$;
CREATE FUNCTION farm_v2_terrace.commit_paid_auto_tap_batch_v1(p_actor uuid,p_team uuid,p_week date,p_day date)
RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN
IF NOT EXISTS(SELECT FROM public.fixture WHERE actor_id=p_actor AND events=2) THEN RAISE EXCEPTION 'INTERACTIONS_NOT_SETTLED_BEFORE_TAP'; END IF;
IF EXISTS(SELECT FROM public.fixture WHERE actor_id=p_actor AND replay_tap) THEN RETURN '{"status":"replayed"}'; END IF;
UPDATE public.fixture SET taps=taps+3,done=true WHERE actor_id=p_actor;
RETURN '{"status":"taps_settled","receipts":[{},{},{}]}'; END$$;
`);
await db.exec(readFileSync('docs/sql/candidates/terrace-native-auto-sweep-entry.candidate.sql','utf8'));
const run=async()=>(await db.query('SELECT farm_v2_terrace.run_due_auto_hunts_v1() r')).rows[0].r;
const state=async()=>(await db.query('SELECT done,taps,events,entitlement FROM public.fixture ORDER BY actor_id')).rows;
const start=await state();
assert.deepEqual(await run(),{status:'disabled',ran:0,skipped:0});
await db.exec('UPDATE farm_v2_terrace.auto_hunt_run_control_v1 SET enabled=true');
await assert.rejects(run(),/TERRACE_AUTO_INTERACTION_AUTHORITY_UNAVAILABLE/);
assert.deepEqual(await state(),start);
await db.exec(`CREATE FUNCTION farm_v2_terrace.commit_paid_auto_interaction_batch_v1(p_actor uuid,p_team uuid,p_week date,p_day date)
RETURNS jsonb LANGUAGE plpgsql AS $$DECLARE bad bool; BEGIN
UPDATE public.fixture SET events=events+2 WHERE actor_id=p_actor RETURNING reject_event INTO bad;
RETURN jsonb_build_object('status','ok','initial_remaining',2,'applied',CASE WHEN bad THEN 1 ELSE 2 END);END$$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_paid_auto_interaction_batch_v1(uuid,uuid,date,date) FROM PUBLIC;`);
assert.deepEqual(await run(),{status:'incomplete',ran:1,skipped:1});
assert.deepEqual(await state(),[{done:true,taps:3,events:2,entitlement:1},{done:false,taps:0,events:0,entitlement:1}]);
await db.exec('UPDATE public.fixture SET reject_event=false,replay_tap=true WHERE NOT done');
const beforeReplay=await state();
assert.deepEqual(await run(),{status:'incomplete',ran:0,skipped:1});
assert.deepEqual(await state(),beforeReplay);
await db.exec('UPDATE public.fixture SET replay_tap=false,entitlement=0 WHERE NOT done');
const beforeRevoked=await state();
assert.deepEqual(await run(),{status:'incomplete',ran:0,skipped:1});
assert.deepEqual(await state(),beforeRevoked);
await db.exec('UPDATE public.fixture SET entitlement=1 WHERE NOT done');
assert.deepEqual(await run(),{status:'ok',ran:1,skipped:0});
assert.deepEqual(await run(),{status:'ok',ran:0,skipped:0});
for(const role of ['anon','authenticated','service_role','farm_v2_runtime']){
const acl=await db.query("SELECT has_function_privilege($1,'farm_v2_terrace.run_due_auto_hunts_v1()','EXECUTE') allowed",[role]);
assert.equal(acl.rows[0].allowed,false);
}
console.log('AUTO_SWEEP_ENTRY_PASS closed, missing interaction no writes, interaction before tap, replay rollback, entitlement recheck, retry no duplication, runtime denied');
}finally{await db.close()}})().catch(e=>{console.error(e);process.exitCode=1});
