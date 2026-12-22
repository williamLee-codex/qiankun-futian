const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
const { PGlite } = require(process.argv[2]);
const root = resolve(__dirname, '../..');
const privateSQL = execFileSync('git', ['-C', root, 'show',
  '970e5385:docs/sql/candidates/terrace-native-auto-sweep-entry.candidate.sql'], { encoding: 'utf8' });
const candidate = readFileSync(resolve(root,
  'docs/sql/candidates/terrace-native-auto-scheduler-runtime-closed.candidate.sql'), 'utf8');
const callable = 'farm_v2_terrace.invoke_scheduled_auto_hunts_v1()';
(async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE ROLE farm_v2_runtime LOGIN; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA farm_v2_terrace; GRANT USAGE ON SCHEMA farm_v2_terrace TO farm_v2_runtime,anon,authenticated,service_role;
      CREATE TABLE farm_v2_terrace.auto_hunt_run_control_v1(singleton bool PRIMARY KEY,enabled bool NOT NULL DEFAULT false);
      INSERT INTO farm_v2_terrace.auto_hunt_run_control_v1 VALUES(true,false);
      ALTER TABLE farm_v2_terrace.auto_hunt_run_control_v1 ENABLE ROW LEVEL SECURITY;`);
    await db.exec(privateSQL);
    await db.exec(candidate);
    const acl = (await db.query(`SELECT has_function_privilege('farm_v2_runtime','${callable}','EXECUTE') AS allowed,
      has_function_privilege('anon','${callable}','EXECUTE') AS anon,
      has_function_privilege('authenticated','${callable}','EXECUTE') AS auth,
      has_function_privilege('service_role','${callable}','EXECUTE') AS service,
      has_function_privilege('farm_v2_runtime','farm_v2_terrace.run_due_auto_hunts_v1()','EXECUTE') AS private,
      has_table_privilege('farm_v2_runtime','farm_v2_terrace.auto_hunt_run_control_v1','SELECT') AS table_access`)).rows[0];
    assert.deepEqual(acl,{allowed:true,anon:false,auth:false,service:false,private:false,table_access:false});
    await db.exec('SET SESSION AUTHORIZATION farm_v2_runtime');
    assert.deepEqual((await db.query(`SELECT ${callable} AS result`)).rows[0].result,
      {status:'disabled',ran:0,skipped:0});
    await assert.rejects(db.query('SELECT farm_v2_terrace.run_due_auto_hunts_v1()'), /permission denied/);
    await db.exec('SET SESSION AUTHORIZATION postgres');
    await assert.rejects(db.query(`SELECT ${callable}`), /TERRACE_AUTO_SCHEDULER_FORBIDDEN/);
    await db.exec(`DROP FUNCTION ${callable}; UPDATE farm_v2_terrace.auto_hunt_run_control_v1 SET enabled=true`);
    await assert.rejects(db.exec(candidate), /TERRACE_AUTO_SCHEDULER_INSTALL_REQUIRES_CLOSED/);
    await db.exec('ROLLBACK');
    await db.exec('UPDATE farm_v2_terrace.auto_hunt_run_control_v1 SET enabled=false');
    await db.exec(`CREATE OR REPLACE FUNCTION farm_v2_terrace.run_due_auto_hunts_v1() RETURNS jsonb
      LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms'
      AS $$BEGIN RETURN '{}'::jsonb; END$$`);
    await assert.rejects(db.exec(candidate), /TERRACE_AUTO_SCHEDULER_AUTHORITY_MISMATCH/);
    await db.exec('ROLLBACK');
    console.log('AUTO_RUNTIME_NEW_BOUNDARY_PASS exact_private_pin,closed_install,service_only,disabled_zero,private_and_table_denied,owner_denied,drift_denied');
  } finally { await db.close(); }
})().catch(e => { console.error(e.message); process.exitCode=1; });
