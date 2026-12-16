import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";

const url = process.env.FARM_FORMATION_PG16_FIXTURE;
it.skipIf(!url)("persists free switching, effects, expiry and festival redemption in PostgreSQL 16", async () => {
  const endpoint = new URL(url!);
  if (endpoint.protocol !== "postgresql:" || endpoint.hostname !== "127.0.0.1" ||
      endpoint.pathname !== "/farm_formation_pg16_fixture" || !endpoint.port || endpoint.search) {
    throw new Error("LOCAL_FORMATION_FIXTURE_REQUIRED");
  }
  vi.stubEnv("DATABASE_URL", url);
  vi.stubEnv("FARM_V2_LOCAL_COINS_ENABLED", "0");
  const { pool } = await import("@workspace/db");
  const { farmV2WalletJournalPool } = await import("./farm-v2-wallet-saga");
  try {
    const { mutateFarmV2Workshop } = await import("./farm-v2-workshop");
    const { formationBonuses, applyHarvestYield } = await import("../../../qiankun-farm/src/game/v2/formationEffects");
    const { FORMATION_DEFINITIONS } = await import("../../../qiankun-farm/src/game/v2/formationCatalog");
    const { rows: [guard] } = await pool.query("select host(inet_server_addr()) host, current_database() db, current_setting('server_version_num')::int/10000 major");
    expect(guard).toEqual({ host: "127.0.0.1", db: "farm_formation_pg16_fixture", major: 16 });
    await pool.query(`
      create table farm_v2_player_state(
        user_id text primary key, first_farm_entered_at timestamptz, effective_paid_crystals integer not null default 0,
        access_state jsonb not null,warehouse_state jsonb not null,mission_state jsonb not null,pet_state jsonb not null,
        farmer_state jsonb not null,chaos_seed_state jsonb,updated_at timestamptz default now()
      );
      create table farm_v2_mutation(
        user_id text,request_id text,action text not null,response jsonb,transaction_state text not null default 'PENDING',
        wallet_direction text,wallet_currency text,wallet_amount integer,wallet_transaction jsonb,failure_code text,
        updated_at timestamptz default now(),created_at timestamptz default now(),primary key(user_id,request_id)
      );`);
    const id = randomUUID();
    const [tier1, tier2] = FORMATION_DEFINITIONS;
    const now = Date.now();
    const userYear = Number(new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Asia/Taipei" }).format(now));
    const secureHash = createHash("sha256").update(randomUUID()).digest("hex");
    const festival = { id: "FORMATION_FESTIVAL_MOON", codeHash: secureHash, startsAt: now - 1000, expiresAt: now + 86400000, year: userYear };
    vi.stubEnv("FARM_V2_FESTIVAL_CODES", JSON.stringify([festival]));
    const formations = [{ id: tier1.id, expiresAt: null }, { id: tier2.id, expiresAt: now - 1000 }];
    await pool.query("insert into farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,'{}',$2,'{}','{}','{}')",
      [id, { workshop: { pots: [], decor: [], potGallery: {}, decorGallery: {}, materials: {}, formations, activeFormation: tier2.id } }]);
    const run = (requestId: string, command: Parameters<typeof mutateFarmV2Workshop>[0]["command"]) =>
      mutateFarmV2Workshop({ userId: id, requestId, launchToken: "isolated-fixture-no-network", command });
    const set = (key: string, formationId: string | null) => run(key, { kind: "switchFormation", formationId });
    const read = async () => (await pool.query("select warehouse_state from farm_v2_player_state where user_id=$1", [id])).rows[0].warehouse_state;
    expect(applyHarvestYield(100, formationBonuses(await read(), now))).toBe(100);
    await expect(set("expired", tier2.id)).rejects.toThrow("FORMATION_NOT_OWNED");
    expect((await read()).workshop.formations).toEqual(formations);
    const [equip, duplicate] = await Promise.all([set("equip", tier1.id), set("equip", tier1.id)]);
    expect(equip).toEqual(duplicate);
    expect(equip.cost).toBe(0);
    let state = await read();
    expect(state.workshop.activeFormation).toBe(tier1.id);
    expect(state.workshop.formations).toEqual([{ id: tier1.id, expiresAt: null }]);
    expect(formationBonuses(state, now)).toEqual(tier1.bonusRatios);
    expect(applyHarvestYield(100, formationBonuses(state, now))).toBeGreaterThan(100);
    expect((await set("remove", null)).cost).toBe(0);
    state = await read();
    expect(state.workshop.activeFormation).toBeNull();
    expect(state.workshop.formations).toEqual([{ id: tier1.id, expiresAt: null }]);
    expect(applyHarvestYield(100, formationBonuses(state, now))).toBe(100);
    await expect(run("invalid-code", { kind: "redeemFormationCode", codeHash: "0".repeat(64) })).rejects.toThrow("INVALID_FORMATION_CODE");
    const redeem = { kind: "redeemFormationCode", codeHash: secureHash } as const;
    const redeemed = await run("festival", redeem);
    expect(await run("festival", redeem)).toEqual(redeemed);
    state = await read();
    expect(state.workshop.formations).toEqual([{ id: tier1.id, expiresAt: null }, { id: festival.id, expiresAt: festival.expiresAt }]);
    const { rows } = await pool.query("select request_id,transaction_state,wallet_amount from farm_v2_mutation where user_id=$1 order by request_id", [id]);
    expect(rows).toEqual(["equip", "festival", "remove"].map(request_id => ({ request_id, transaction_state: "COMPLETED", wallet_amount: null })));
    console.log("FORMATION_NATIVE_PG16_PASS equipped=true unequipped=true elapsed_rejected=true permanent_preserved=true actual_bonus=true redeemed_once=true wallet_debits=0");
  } finally {
    await Promise.all([pool.end(), farmV2WalletJournalPool.end()]);
    vi.unstubAllEnvs();
  }
}, 30000);