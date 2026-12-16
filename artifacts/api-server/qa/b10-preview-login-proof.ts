import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const host = "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
const ref = "xiaowei/farm-v2-b10-neon-maintained-batch-20261217";
const project = "prj_yHLoOaazys2QKouxgRwWox4czYRy";
const owner = "8d4355a2-dd91-4392-b1f8-12b9ec52d4fc";
const { Client } = createRequire(new URL("../../../lib/db/package.json", import.meta.url))("pg") as typeof import("pg");
let stage = "guard";

async function prove() {
  const e = process.env;
  assert.equal(e.VERCEL_ENV, "preview");
  assert.equal(e.NODE_ENV, "production");
  assert.equal(e.VERCEL_GIT_COMMIT_REF, ref);
  assert.equal(e.VERCEL_PROJECT_ID, project);
  assert.equal(e.FARM_V2_TEST_ACTOR_ID, owner);
  assert.equal(e.FARM_V2_ENTRY_ENABLED, "0");
  assert.equal(e.FARM_V2_ATOMIC_POT_ENABLED, "0");
  assert.equal(e.FARM_DB_CONNECTION_MODE, "direct");
  assert.equal(e.FARM_V2_PREVIEW_DB_HOST, host);
  for (const key of ["FARM_V2_QUICK_HARVEST_0051", "FARM_V2_TALISMAN_ENABLED", "FARM_V2_LOCAL_COINS_ENABLED", "FARM_V2_LINLANG_DISPLAY_ENABLED", "FARM_V2_FARMER_SPIRIT_HISTORY"]) assert(e[key] !== "1");
  assert(!e.FARM_DB_CA_FILE && !e.FARM_V2_PLATFORM_AUTOMATION_SECRET);
  const endpoint = new URL(e.DATABASE_URL ?? "");
  assert(["postgres:", "postgresql:"].includes(endpoint.protocol) && endpoint.hostname === host &&
    endpoint.pathname === "/neondb" && endpoint.username === "farm_v2_runtime" && endpoint.password &&
    !endpoint.hash && (!endpoint.port || endpoint.port === "5432"));
  assert([...endpoint.searchParams.keys()].every(key => ["sslmode", "channel_binding"].includes(key)));
  assert(endpoint.searchParams.getAll("sslmode").length === 1 && ["require", "verify-full"].includes(endpoint.searchParams.get("sslmode") ?? ""));
  const binding = endpoint.searchParams.getAll("channel_binding");
  assert(binding.length === 0 || (binding.length === 1 && binding[0] === "require"));
  endpoint.search = "";
  const client = new Client({ connectionString: endpoint.href, ssl: { rejectUnauthorized: true },
    enableChannelBinding: binding.length === 1, connectionTimeoutMillis: 6000, query_timeout: 10000,
    application_name: "farm_b10_batch_rollback_only" });
  try {
    stage = "assert_neon_scope";
    await client.connect();
    assert(client.connection.stream.encrypted && client.connection.stream.authorized);
    await client.query("BEGIN READ ONLY");
    let canDouble = false;
    try {
      const { rows: [scope] } = await client.query(`
        select current_database()='neondb' and current_user='farm_v2_runtime'
          and current_setting('neon.project_id',true)='cool-heart-51218275'
          and current_setting('neon.branch_id',true)='br-billowing-star-bi0jjh9p' as target,
          exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where n.nspname='farm_v2_rewards' and p.proname='finish_double_harvest'
              and pg_get_function_identity_arguments(p.oid) is not null
              and has_function_privilege(current_user,p.oid,'execute')) as double_rpc
      `);
      assert.equal(scope?.target, true);
      canDouble = scope.double_rpc;
    } finally {
      await client.query("ROLLBACK");
    }
    stage = "load_maintained_batch";
    const { db, pool } = await import("@workspace/db");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { runFarmV2QuickAction } = await import("../src/lib/farm-v2-quick-action");
    const { stampFarmHarvestBatch } = await import("../../qiankun-farm/src/game/v2/farmHarvestCarry");
    const requestId = "b10-neon-batch-" + randomUUID();
    const read = async () => (await client.query(`
      select p.warehouse_state, p.updated_at,
        (select jsonb_agg(to_jsonb(l) order by l.land_id) from public.farm_v2_land l where l.user_id=p.user_id) plots,
        (select count(*)::int from public.farm_v2_mutation where user_id=p.user_id and request_id=$2) receipts
      from public.farm_v2_player_state p where p.user_id=$1`, [owner, requestId])).rows[0];
    const originalTx = db.transaction;
    const priorQuick = e.FARM_V2_QUICK_HARVEST_0051;
    const rollback = Error("ROLLBACK_ONLY");
    let before: Awaited<ReturnType<typeof read>>;
    let passed = false;
    try {
      await drizzle(client).transaction(async outer => {
        stage = "lock_exact_test_fixture";
        await client.query("SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'; SET LOCAL idle_in_transaction_session_timeout='10s'");
        assert.equal((await client.query("select 1 from public.farm_v2_player_state where user_id=$1 for update", [owner])).rowCount, 1);
        assert.equal((await client.query("select 1 from public.farm_v2_land where user_id=$1 order by land_id for update", [owner])).rowCount, 6);
        before = await read();
        assert.equal(before.receipts, 0);
        assert.equal(before.plots.length, 6);
        assert(before.plots.every((p: {lifecycle: string; planted_quantity: number}) =>
          ["EMPTY", "LOCKED"].includes(p.lifecycle) && p.planted_quantity === 0));
        assert.equal(before.warehouse_state.crops[2], 0);
        assert.equal(before.warehouse_state.crops[6], 0);

        stage = "prepare_rollback_fixture";
        const now = Date.now();
        const plantedAt = now - 2 * 3600000;
        const stamped = stampFarmHarvestBatch(before.warehouse_state, { landId: 2, plantedAt }, 0, 16);
        assert.equal((await client.query("update public.farm_v2_player_state set warehouse_state=$2::jsonb where user_id=$1", [owner, JSON.stringify(stamped)])).rowCount, 1);
        assert.equal((await client.query("update public.farm_v2_land set access_active=true,lifecycle='MATURE',planted_quantity=3,planted_at=$2,matures_at=$3 where user_id=$1 and land_id in (2,6)", [owner, new Date(plantedAt), new Date(now - 1000)])).rowCount, 2);
        assert.equal((await client.query("update public.farm_v2_land set access_active=true,lifecycle='EMPTY' where user_id=$1 and land_id=3", [owner])).rowCount, 1);

        // Product transactions are savepoints on this one verified connection.
        db.transaction = ((fn: (tx: unknown) => Promise<unknown>) => outer.transaction(fn)) as typeof db.transaction;
        e.FARM_V2_QUICK_HARVEST_0051 = "1";
        stage = "settle_and_replay_maintained_batch";
        const input = { userId: owner, requestId, launchToken: "unused-no-wallet-harvest", action: "harvest" as const, now: new Date(now) };
        const result = await runFarmV2QuickAction(input);
        assert.deepEqual(result.harvested, [2, 6]);
        assert.deepEqual(result.sown, []);
        assert.equal(result.confirmation, null);
        assert.equal(result.harvestCarry?.length, 1);
        const carry = result.harvestCarry[0]!;
        const saved = await read();
        assert.equal(carry.landId, 2);
        assert.equal(carry.creditedQuantity, saved.warehouse_state.crops[2]);
        assert(carry.creditedQuantity > 0 && saved.warehouse_state.crops[6] > 0);
        assert.equal(saved.warehouse_state.harvestSettlementV1.carryByLand[2], carry.carryOut);
        for (const id of [2, 6]) {
          assert.equal(saved.plots[id - 1].lifecycle, "EMPTY");
          assert.equal(Number(saved.plots[id - 1].version), Number(before.plots[id - 1].version) + 1);
        }
        assert.deepEqual(JSON.parse(JSON.stringify(await runFarmV2QuickAction(input))), JSON.parse(JSON.stringify(result)));
        assert.deepEqual(await read(), saved);
        const { rows } = await client.query("select transaction_state from public.farm_v2_mutation where user_id=$1 and request_id=$2", [owner, requestId]);
        assert.deepEqual(rows, [{ transaction_state: "COMPLETED" }]);
        console.log("FARM_B10_BATCH_RESULT land2=" + carry.creditedQuantity + " land6=" + saved.warehouse_state.crops[6] +
          " carry_hundredths=" + carry.carryOut + " receipts=1 replay_exact=true double_rpc=" + canDouble);
        passed = true;
        throw rollback;
      }).catch(err => { if (err !== rollback) throw err; });
      stage = "verify_no_residual_fixtures";
      assert(passed && before);
      await client.query("BEGIN READ ONLY");
      try { assert.deepEqual(await read(), before); } finally { await client.query("ROLLBACK"); }
    } finally {
      db.transaction = originalTx;
      if (priorQuick === undefined) delete e.FARM_V2_QUICK_HARVEST_0051;
      else e.FARM_V2_QUICK_HARVEST_0051 = priorQuick;
      await pool.end();
    }
  } finally {
    await client.end().catch(() => {});
  }
  console.log("FARM_B10_NEON_BATCH PASS rollback_exact=true data_left=0");
}

await prove().catch(err => {
  const pgCode = [err?.cause?.code, err?.code].find(code => typeof code === "string" && /^[A-Z0-9]{5}$/.test(code));
  console.error("FARM_B10_NEON_BATCH FAIL stage=" + stage + (pgCode ? " sqlstate=" + pgCode : ""));
  process.exitCode = 1;
});