const assert=require('node:assert/strict'),{readFileSync}=require('node:fs'),{PGlite}=require(process.argv[2]);
(async()=>{const db=new PGlite();try{
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE farm_v2_runtime;
CREATE SCHEMA farm_v2_terrace;
CREATE TABLE farm_v2_terrace.team_seats_v1(week date,team_id uuid,occupant_id uuid,seated_at timestamptz);
CREATE TABLE farm_v2_terrace.live_tiles_v1(week date,team_id uuid,layer_no smallint,barrier int);
CREATE TABLE farm_v2_terrace.native_event_interactions_v1(actor_id uuid,request_key text,week date,team_id uuid,day date,ambient text,PRIMARY KEY(actor_id,request_key));
CREATE TABLE fixture_plan(ambients text[],result_mode text);
INSERT INTO fixture_plan VALUES(ARRAY['ambient-02','ambient-05'],'ok');
CREATE FUNCTION farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(uuid,uuid,date,date,timestamptz)
RETURNS jsonb LANGUAGE sql AS $$SELECT CASE WHEN $5 IS NOT NULL THEN '{"status":"ok"}'::jsonb ELSE '{"status":"unconfirmed"}'::jsonb END$$;
CREATE FUNCTION farm_v2_terrace.commit_native_event_interaction_v1(p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_ambient text)
RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN
IF p_ambient='ambient-05' AND EXISTS(SELECT FROM public.fixture_plan WHERE result_mode='bad') THEN RETURN '{"status":"ok"}'; END IF;
INSERT INTO farm_v2_terrace.native_event_interactions_v1 VALUES(p_actor,p_key,p_week,p_team,p_week+1,p_ambient);
RETURN jsonb_build_object('status',CASE WHEN p_ambient='ambient-02' THEN 'none' ELSE 'ok' END,'ambient_id',p_ambient,'week_key',p_week,'day_key',p_week+1);
END$$;`);
await db.exec(readFileSync('docs/sql/candidates/terrace-native-auto-interaction-batch.candidate.sql','utf8'));
const a='00000000-0000-4000-8000-000000000001',t='00000000-0000-4000-8000-000000000002',w='2026-12-21',d='2026-12-22';
await db.query('INSERT INTO farm_v2_terrace.team_seats_v1 VALUES($1,$2,$3,now())',[w,t,a]);
await db.query('INSERT INTO farm_v2_terrace.live_tiles_v1 VALUES($1,$2,1,120)',[w,t]);
const run=async()=>(await db.query('SELECT farm_v2_terrace.commit_paid_auto_interaction_batch_v1($1,$2,$3,$4) r',[a,t,w,d])).rows[0].r;
const rows=async()=>(await db.query('SELECT ambient FROM farm_v2_terrace.native_event_interactions_v1 ORDER BY request_key')).rows.map(r=>r.ambient);
await assert.rejects(run(),/TERRACE_AUTO_INTERACTION_PLAN_UNAVAILABLE/);
assert.deepEqual(await rows(),[]);
await db.exec(`CREATE FUNCTION farm_v2_terrace.read_native_auto_interaction_plan_v1(uuid,uuid,date,date) RETURNS text[] LANGUAGE sql AS $$SELECT ambients FROM public.fixture_plan$$;`);
await db.exec("UPDATE fixture_plan SET ambients=ARRAY['ambient-99']");
await assert.rejects(run(),/TERRACE_AUTO_INTERACTION_PLAN_INVALID/);
await db.exec("UPDATE fixture_plan SET ambients=ARRAY['ambient-02','ambient-05'],result_mode='bad'");
await assert.rejects(run(),/TERRACE_AUTO_INTERACTION_RECEIPT_UNCONFIRMED/);
assert.deepEqual(await rows(),[]);
await db.exec('UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=0');
await assert.rejects(run(),/TERRACE_AUTO_INTERACTION_LAYER_UNAVAILABLE/);
assert.deepEqual(await rows(),[]);
await db.exec("UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=120; UPDATE fixture_plan SET result_mode='ok'");
assert.deepEqual(await run(),{status:'ok',initial_remaining:2,applied:2});
assert.deepEqual(await rows(),['ambient-02','ambient-05']);
await assert.rejects(run(),/TERRACE_AUTO_INTERACTION_ORPHANED_REPLAY/);
assert.deepEqual(await rows(),['ambient-02','ambient-05']);
assert.equal((await db.query("SELECT has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_paid_auto_interaction_batch_v1(uuid,uuid,date,date)','EXECUTE') a")).rows[0].a,false);
console.log('AUTO_INTERACTION_BATCH_PASS missing/invalid plan, one-row failure full rollback, unsupported layer closed, ordered exact receipts, orphan denied');
}finally{await db.close()}})().catch(e=>{console.error(e);process.exitCode=1});
