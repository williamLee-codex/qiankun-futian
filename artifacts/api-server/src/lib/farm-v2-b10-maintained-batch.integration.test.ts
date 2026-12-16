import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";

const dbUrl = process.env.FARM_B10_BATCH_FIXTURE_DB;
it.skipIf(!dbUrl)("settles the maintained batch once and rolls back a late write on historical PostgreSQL", async () => {
  const endpoint = new URL(dbUrl!);
  if (endpoint.protocol !== "postgresql:" || endpoint.hostname !== "127.0.0.1" ||
      endpoint.pathname !== "/farm_v2_neon_fixture" || !endpoint.port || endpoint.search) {
    throw new Error("DISPOSABLE_HISTORICAL_FARM_FIXTURE_REQUIRED");
  }
  vi.stubEnv("DATABASE_URL", dbUrl);
  vi.stubEnv("FARM_V2_QUICK_HARVEST_0051", "1");
  vi.stubEnv("FARM_V2_TALISMAN_ENABLED", "1");
  vi.stubEnv("FARM_V2_RANK_EARNINGS_CAPTURE", "1");
  vi.stubEnv("FARM_V2_FARMER_SPIRIT_HISTORY", undefined);
  const { pool } = await import("@workspace/db");
  try {
    const { runFarmV2QuickAction } = await import("./farm-v2-quick-action");
    const { createEmptyFarmWarehouse } = await import("../../../qiankun-farm/src/game/v2/warehouseRuntime");
    const { stampFarmHarvestBatch } = await import("../../../qiankun-farm/src/game/v2/farmHarvestCarry");
    const { createMissionState } = await import("../../../qiankun-farm/src/game/v2/missionRuntime");
    const { rows: [scope] } = await pool.query(
      "select host(inet_server_addr()) host, current_database() db, md5(prosrc) finish from pg_proc where oid=to_regprocedure('farm_v2_rewards.finish_double_harvest(text,text,text,integer)')",
    );
    expect(scope).toEqual({ host: "127.0.0.1", db: "farm_v2_neon_fixture", finish: "dd6f6e070f9f8ffc6b023fa8bed38256" });
    const actor = randomUUID();
    const now = Date.now();
    const planted = now - 2 * 3600000;
    const requestId = "b10-batch-" + randomUUID();
    const stock = stampFarmHarvestBatch(createEmptyFarmWarehouse(), { landId: 2, plantedAt: planted }, 0, 16);
    await pool.query("insert into auth.users(id) values($1)", [actor]);
    await pool.query("insert into core.users(auth_user_id,status) values($1,'active')", [actor]);
    await pool.query("select public.core_wallet_get_or_create($1)", [actor]);
    await pool.query("insert into public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,$2,'{}',$3,$4,'{}','{}')", [actor, new Date(now - 1000), stock, createMissionState(now)]);
    await pool.query("insert into public.farm_v2_land(user_id,land_id,access_active,lifecycle,planted_quantity,planted_at) values($1,2,true,'MATURE',3,$2),($1,3,true,'EMPTY',0,null),($1,6,true,'MATURE',3,$2)", [actor, new Date(planted)]);
    await pool.query("insert into public.farm_v2_consumable_balances(user_id,item_id,quantity) values($1,'double_harvest',1)", [actor]);
    await pool.query("insert into public.farm_v2_mutation(user_id,request_id,action) values($1,'qa-arm','TALISMAN:double_harvest:2')", [actor]);
    await pool.query("select farm_v2_rewards.arm_double_harvest($1,'qa-arm',2)", [actor]);
    await pool.query("update public.farm_v2_mutation set response=$2::jsonb,transaction_state='COMPLETED' where user_id=$1 and request_id='qa-arm'", [actor, JSON.stringify({ successful: true })]);
    const snapshot = async () => ({
      plots: (await pool.query("select land_id, version, lifecycle from public.farm_v2_land where user_id=$1 order by land_id", [actor])).rows,
      stock: (await pool.query("select warehouse_state from public.farm_v2_player_state where user_id=$1", [actor])).rows[0].warehouse_state,
      arms: (await pool.query("select count(*)::int n from public.farm_v2_double_harvest_arm where user_id=$1", [actor])).rows[0].n,
      receipts: (await pool.query("select transaction_state, response from public.farm_v2_mutation where user_id=$1 and request_id=$2", [actor, requestId])).rows,
    });
    const baseline = await snapshot();
    expect(baseline.arms).toBe(1);
    const input = { userId: actor, requestId, launchToken: "unused-harvest-only", action: "harvest" as const, now: new Date(now) };
    await pool.query(`create function public.b10_test_fail_second_plot() returns trigger language plpgsql as $$ begin raise exception 'B10_TEST_SECOND_PLOT_WRITE'; end $$;
      create trigger b10_test_fail_second_plot before update on public.farm_v2_land for each row when (old.user_id = '${actor}' AND old.land_id = 6) execute function public.b10_test_fail_second_plot();`);
    try {
      await expect(runFarmV2QuickAction(input)).rejects.toMatchObject({ cause: { message: "B10_TEST_SECOND_PLOT_WRITE" } });
      expect(await snapshot()).toEqual(baseline);
    } finally {
      await pool.query("drop trigger b10_test_fail_second_plot on public.farm_v2_land; drop function public.b10_test_fail_second_plot()");
    }
    const [first, retry] = await Promise.all([runFarmV2QuickAction(input), runFarmV2QuickAction(input)]);
    expect(first).toEqual(retry);
    expect(first).toMatchObject({ harvested: [2, 6], sown: [], confirmation: null, harvestCarry: [{ landId: 2, creditedQuantity: 21, carryOut: 48 }] });
    const saved = await snapshot();
    expect(saved.plots.map(p => p.lifecycle)).toEqual(["EMPTY", "EMPTY", "EMPTY"]);
    expect([saved.stock.crops[2], saved.stock.crops[6], saved.arms]).toEqual([21, 18, 0]);
    expect(saved.receipts).toHaveLength(1);
    expect(saved.receipts[0].transaction_state).toBe("COMPLETED");
    expect(await runFarmV2QuickAction(input)).toEqual(first);
    expect(await snapshot()).toEqual(saved);
    console.log("B10_MAINTAINED_BATCH_PASS land2=21 land6=18 carry=48 receipts=1 late_write_rollback=true concurrent_replay=true");
  } finally {
    await pool.end();
    vi.unstubAllEnvs();
  }
}, 30000);