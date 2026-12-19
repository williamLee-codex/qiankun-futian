const assert=require("node:assert/strict"), fs=require("node:fs"), p=require("node:path");
const pg=require(require.resolve("pg",{paths:[process.env.MODS??"."]}));
const target="farm_v2_catalog_preflight_fixture";
const port=Number(process.env.FARM_CATALOG_STAGE_PORT);
assert.ok(port>=56000&&port<=56999&&process.env.FARM_CATALOG_STAGE_FIXTURE==="disposable-loopback");
const cfg={host:"127.0.0.1",port,user:"postgres",ssl:false,statement_timeout:10000};
const admin=new pg.Pool({...cfg,database:"postgres"}), db=new pg.Pool({...cfg,database:target});
const root=p.resolve(__dirname,"../../..");
const from=f=>fs.readFileSync(p.join(root,f),"utf8");
const statement=from("qa/backend-rebuild/neon-preflight/0051-catalog.sql");
const read=async (c=db)=>{const result=await c.query(statement);const report=result.find(x=>x.command==="SELECT");return JSON.parse(Object.values(report.rows[0])[0]);};
(async()=>{
  await admin.query("CREATE DATABASE "+target);
  assert.deepEqual((await db.query("select host(inet_server_addr()) host,current_database() db")).rows[0],{host:"127.0.0.1",db:target});
  const empty=await read();
  assert.equal(empty.hosted_core_binding,"not_evaluated");
  assert.equal(empty.runtime_role_present,false);
  assert.equal(empty.baseline_0051.farm_v2_mutation.columns_and_pk,false);
  assert.equal(empty.flagged_0051_capabilities["farm_v2_rewards.read_consumables(text)"].status,"absent");
  assert.ok(Object.values(empty.staged_only_not_release_prerequisites.schemas_present).every(x=>x===false));
  await db.query(`create role farm_v2_runtime login;
    create role anon nologin; create role authenticated nologin;
    create schema farm_v2_rewards; grant usage on schema farm_v2_rewards to farm_v2_runtime;
    create function public.farm_v2_resolve_verified_wallet_owner(text) returns uuid language sql as 'select null::uuid';
    create table public.farm_v2_consumable_balances(user_id text,item_id text,quantity integer);
    alter table public.farm_v2_consumable_balances enable row level security;
  `);
  for(const f of ["0001_farm_v2_authority_reconciliation.sql","0002_farm_v2_game_baseline.sql"])
    await db.query(from("lib/db/migrations/"+f));
  await db.query("grant select,insert,update on farm_v2_player_state,farm_v2_land,farm_v2_mutation,farm_v2_authorization_attempt to farm_v2_runtime");
  await db.query(from("artifacts/api-server/docs/sql/farm-v2-read-consumables-install.sql"));
  // Stored function exact fingerprint is verified, but it is never executed.
  const proper=await read();
  assert.equal(proper.runtime_role_restricted,true);
  assert.equal(proper.observer_is_runtime,false);
  assert.equal(proper.active_flags_or_service_connectivity,"not_evaluated");
  assert.ok(Object.values(proper.baseline_0051).every(x=>x.columns_and_pk&&x.runtime_acl&&x.private_acl&&x.runtime_is_separate_owner));
  assert.equal(proper.flagged_0051_capabilities["farm_v2_rewards.read_consumables(text)"].status,"catalog_and_body_match");
  assert.equal(proper.protected_storage_metadata["public.farm_v2_consumable_balances"].rls_enabled,true);
  const observer=await db.connect();
  try {
    await observer.query("SET ROLE farm_v2_runtime");
    assert.equal((await read(observer)).observer_is_runtime,true);
  }finally{await observer.query("RESET ROLE");observer.release();}
  await db.query("grant select(user_id) on public.farm_v2_player_state to anon; grant execute on function farm_v2_rewards.read_consumables(text) to public");
  const noisy=await read();
  assert.equal(noisy.baseline_0051.farm_v2_player_state.private_acl,false);
  assert.equal(noisy.flagged_0051_capabilities["farm_v2_rewards.read_consumables(text)"].status,"catalog_mismatch");
  await db.query(`revoke execute on function farm_v2_rewards.read_consumables(text) from public;
    create or replace function farm_v2_rewards.read_consumables(p_user_id text) returns jsonb
      language plpgsql stable security definer set search_path=''
      as $$ begin raise exception 'NO CANDIDATE FUNCTION MAY BE CALLED'; end $$;
    revoke usage on schema farm_v2_rewards from farm_v2_runtime;`);
  assert.equal((await read()).flagged_0051_capabilities["farm_v2_rewards.read_consumables(text)"].status,"catalog_mismatch");
  await db.query("grant usage on schema farm_v2_rewards to farm_v2_runtime");
  assert.equal((await read()).flagged_0051_capabilities["farm_v2_rewards.read_consumables(text)"].status,"fingerprint_mismatch");
  console.log("PASS read-only PostgreSQL catalog: absent, exact 0051 body, no row reads, ACL revocation/leak, changed body, observer/runtime distinction, staging separate.");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await db.end();await admin.end();});
