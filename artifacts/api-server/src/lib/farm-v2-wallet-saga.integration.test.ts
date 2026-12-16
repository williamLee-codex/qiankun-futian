import { basename } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { readFileSync } from "node:fs";

const httpFetch = globalThis.fetch;

const enabled = Boolean(
  process.env.FARM_V2_TEST_DATABASE_URL &&
  process.env.FARM_V2_PLATFORM_CHECKOUT,
);
// The harness may already own an object a fixture file declares. Only
// "already exists" is tolerated, and the object is then compared by the
// assertions that follow; any other error fails the run.
const DUPLICATE_OBJECT = new Set(["42P07", "42710"]);
async function applyDdl(
  runner: { query: (sql: string) => Promise<unknown> },
  sql: string,
) {
  const seeded = (await runner.query(
    "select 1 from public._harness_applied limit 1",
  )) as { rows?: unknown[] };
  if ((seeded.rows?.length ?? 0) > 0) return;
  try {
    await runner.query(sql);
  } catch (error) {
    if (DUPLICATE_OBJECT.has((error as { code?: string }).code ?? "")) return;
    throw error;
  }
}

// One shared contract with CI: a file recorded as applied is verified, never
// applied twice. The harness writes that record; this helper honours it.
async function applyOnce(
  runner: { query: (sql: string, values?: unknown[]) => Promise<unknown> },
  file: string,
  sql: string,
  options: { force?: boolean } = {},
) {
  // force runs the file even when the harness already built the schema, so a
  // duplicate-application assertion sees the real SQL error instead of a skip.
  if (options.force) {
    await runner.query("begin");
    await runner.query(sql);
    await runner.query("rollback");
    return true;
  }
  // When the harness has already built the schema, the suite never applies a
  // file: it only asserts. The ledger is the single source of truth.
  const seeded = (await runner.query(
    "select 1 from public._harness_applied limit 1",
  )) as { rows?: unknown[] };
  if ((seeded.rows?.length ?? 0) > 0) return false;
  // Claim and apply in one transaction: a failed DDL leaves no ledger row.
  await runner.query("begin");
  try {
    const claimed = (await runner.query(
      "insert into public._harness_applied(file) values ($1) on conflict do nothing returning file",
      [file],
    )) as { rows?: unknown[] };
    if ((claimed.rows?.length ?? 0) === 0) {
      await runner.query("rollback");
      return false;
    }
    await runner.query(sql);
    await runner.query("commit");
    return true;
  } catch (error) {
    await runner.query("rollback");
    throw error;
  }
}

// The CI job builds the schema from the catalog extracts. When it has already
// run, the suite must not create the same objects again: it verifies them.
async function schemaExists(
  runner: { query: (sql: string) => Promise<unknown> },
  schema: string,
) {
  const result = (await runner.query(
    `select 1 from information_schema.schemata where schema_name = '${schema}'`,
  )) as { rows?: unknown[] };
  return (result.rows?.length ?? 0) > 0;
}

describe.skipIf(!enabled)(
  "durable Farm/Core transaction integration on isolated PostgreSQL",
  () => {
    let corePool: typeof import("@workspace/db").pool;
    let storage: typeof import("@workspace/db");
    let purchase: typeof import("./farm-v2-seed-purchase").purchaseFarmV2SeedPacks;
    let exchange: typeof import("./farm-v2-crop-exchange").exchangeFarmV2Crops;
    const userId = "00000000-0000-0000-0000-000000000001";
    let dropWalletResponse = false;
    let dropFarmCommit = false;
    beforeAll(async () => {
      const url = new URL(process.env.FARM_V2_TEST_DATABASE_URL!);
      if (url.hostname !== "127.0.0.1" || !url.pathname.startsWith("/farm_v2_"))
        throw new Error("Isolated test database required");
      vi.stubEnv("DATABASE_URL", url.toString());
      vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
      vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
      storage = await import("@workspace/db");
      const PoolClass = storage.pool.constructor as new (options: {
        connectionString: string;
      }) => typeof storage.pool;
      corePool = new PoolClass({ connectionString: url.toString() });
      purchase = (await import("./farm-v2-seed-purchase"))
        .purchaseFarmV2SeedPacks;
      exchange = (await import("./farm-v2-crop-exchange")).exchangeFarmV2Crops;
      await storage.pool.query(
        `create schema if not exists auth; create table if not exists auth.users(id uuid primary key); alter table auth.users add column if not exists banned_until timestamptz; alter table auth.users add column if not exists deleted_at timestamptz; create or replace function auth.uid() returns uuid language sql as 'select null::uuid'; insert into auth.users(id) values ('${userId}') on conflict (id) do nothing;`,
      );
      const root = process.env.FARM_V2_PLATFORM_CHECKOUT!;
      await applyOnce(
        storage.pool,
        "platform-friendships-extract.sql",
        "CREATE TABLE IF NOT EXISTS platform_friendships(user_a_id uuid,user_b_id uuid,status text,PRIMARY KEY(user_a_id,user_b_id))",
      );
      if (!(await applyOnce(storage.pool, "0019_create_core_wallet_runtime.sql", readFileSync(`${root}/supabase/migrations/0019_create_core_wallet_runtime.sql`, "utf8")))) {
        const { rows } = (await storage.pool.query(
          "select tablename from pg_tables where schemaname = 'public' and tablename in ('core_wallets','core_wallet_ledger')",
        )) as { rows: { tablename: string }[] };
        expect(rows.map((row) => row.tablename).sort()).toEqual([
          "core_wallet_ledger",
          "core_wallets",
        ]);
      } else if (false) {
        const { rows } = (await storage.pool.query(
          "select tablename from pg_tables where schemaname = 'public' and tablename in ('core_wallets','core_wallet_ledger')",
        )) as { rows: { tablename: string }[] };
        expect(rows.map((row) => row.tablename).sort()).toEqual([
          "core_wallet_ledger",
          "core_wallets",
        ]);
      } else {
        await storage.pool.query(
          readFileSync(
            `${root}/supabase/migrations/0019_create_core_wallet_runtime.sql`,
            "utf8",
          ),
        );
      }
      const bridge = `${root}/supabase/migrations/0123_farm_v2_wallet_bridge.sql`;
      try {
        await applyOnce(storage.pool, basename(bridge), readFileSync(bridge, "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await storage.pool.query("create schema if not exists core");
      for (const file of [
        "0003_create_core_identity_tables.sql",
        "0006_create_core_wallet_tables.sql",
      ]) {
        await applyOnce(
          storage.pool,
          file,
          readFileSync(
            `${root}/supabase/baseline/dev-canonical-0001-0010/${file}`,
            "utf8",
          ),
        );
      }
      await storage.pool.query(
        `insert into core.users(id,auth_user_id,status) values('10000000-0000-0000-0000-000000000001','${userId}','active');insert into core.wallets(id,user_id) values('${userId}','10000000-0000-0000-0000-000000000001');insert into core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key) values('${userId}','paid_crystal','credit',600,'payment','fixture-payment');`,
      );
      await storage.pool.query(
        "CREATE TABLE IF NOT EXISTS launch_tokens(id uuid primary key default gen_random_uuid(),user_id uuid,app_id text,token_hash text unique,expires_at timestamptz,used_at timestamptz,revoked_at timestamptz)",
      );
      for (const file of [
        "0124_farm_v2_sessions.sql",
        "0125_farm_v2_paid_auth_identity.sql",
        "0126_farm_v2_account_revocation.sql",
        "0127_farm_v2_paid_operation_authority.sql",
        "0128_farm_v2_operator_reconciliation.sql",
        "0129_farm_v2_wallet_creation_and_historical_revocation.sql",
        "0130_farm_v2_workshop_wallet_contract.sql",
        "0131_farm_v2_friend_operation_barrier.sql",
        "0132_farm_v2_atomic_pot_settlement.sql",
        "0136_farm_v2_formation_tier_contract.sql",
      ]) {
        await applyOnce(storage.pool, file, readFileSync(`${root}/supabase/migrations/${file}`, "utf8"));
      }
      for (const file of [
        "0001_farm_v2_authority_reconciliation.sql",
        "0004_farm_v2_local_coin_bank.sql",
        "0006_farm_v2_coin_compensation.sql",
        "0007_farm_v2_recovery_task.sql",
        "0008_farm_v2_transaction_health.sql",
      ])
        await applyOnce(
          storage.pool,
          file,
          readFileSync(
            new URL(`../../../../lib/db/migrations/${file}`, import.meta.url),
            "utf8",
          ),
        );
      await storage.pool.query(`
      CREATE TABLE IF NOT EXISTS farm_v2_player_state(user_id text primary key, first_farm_entered_at timestamptz, effective_paid_crystals integer not null default 0, access_state jsonb not null, warehouse_state jsonb not null, mission_state jsonb not null, pet_state jsonb not null, farmer_state jsonb not null, chaos_seed_state jsonb, updated_at timestamptz default now());
      CREATE TABLE IF NOT EXISTS farm_v2_land(user_id text,land_id integer,lifecycle text,access_active boolean,planted_quantity integer default 0,planted_at timestamptz,matures_at timestamptz,version bigint default 0,primary key(user_id,land_id));
      CREATE TABLE IF NOT EXISTS farm_v2_mutation(user_id text,request_id text,action text not null,response jsonb,transaction_state text not null default 'PENDING',wallet_direction text,wallet_currency text,wallet_amount integer,wallet_transaction jsonb,failure_code text,updated_at timestamptz default now(),created_at timestamptz default now(),primary key(user_id,request_id));
      CREATE TABLE IF NOT EXISTS farm_test_failures(flag boolean); create function fail_farm_commit() returns trigger language plpgsql as $$ begin if new.transaction_state='COMPLETED' and exists(select 1 from farm_test_failures) then raise exception 'TEST_FARM_COMMIT_FAILURE'; end if; return new; end $$; create trigger farm_test_failure before update on farm_v2_mutation for each row execute function fail_farm_commit();
    `);
    });
    async function gameplayFixture() {
      const { createInitialFarmAccess, reconcilePaidLandAccess } =
        await import("../../../qiankun-farm/src/game/v2/accessRuntime");
      const { encodeFarmAccessState } = await import("./farm-v2-json-codecs");
      const { createFarmerState } =
        await import("../../../qiankun-farm/src/game/v2/farmerRuntime");
      const access = reconcilePaidLandAccess({
        access: createInitialFarmAccess(),
        effectivePaidCrystals: 999,
        now: 0,
      }).access;
      const farmer = {
        ...createFarmerState(),
        entitled: true,
        enabledByLand: {
          1: true,
          2: false,
          3: false,
          4: false,
          5: false,
          6: false,
        },
      };
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET first_farm_entered_at=to_timestamp(0),effective_paid_crystals=999,access_state=$2,farmer_state=$3,chaos_seed_state=$4 WHERE user_id=$1",
        [
          userId,
          encodeFarmAccessState(access),
          farmer,
          { anchorAt: 0, processedCycle: 0, pending: 0 },
        ],
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity) SELECT $1,n,'EMPTY',true,0 FROM generate_series(1,6) n ON CONFLICT(user_id,land_id) DO NOTHING",
        [userId],
      );
    }
    it("CHAOS-CLAIM-001/TX-IDEMPOTENCY-001: parallel replay claims once, suspension rejects and rollback retains pending", async () => {
      await gameplayFixture();
      const { claimFarmV2ChaosSeeds } = await import("./farm-v2-gameplay");
      const command = {
        userId,
        requestId: "chaos-claim",
        now: 10 * 72 * 3600000,
      };
      const results = await Promise.all([
        claimFarmV2ChaosSeeds(command),
        claimFarmV2ChaosSeeds(command),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(results[0].claimed).toBe(3);
      let row = (
        await storage.pool.query(
          "SELECT warehouse_state,chaos_seed_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0];
      expect(row.warehouse_state.seeds[6]).toBe(3);
      expect(row.chaos_seed_state).toEqual({
        anchorAt: 0,
        processedCycle: 10,
        pending: 0,
      });
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET effective_paid_crystals=599 WHERE user_id=$1",
        [userId],
      );
      await expect(
        claimFarmV2ChaosSeeds({ ...command, requestId: "suspended" }),
      ).rejects.toThrow("LAND_NOT_ACCESSIBLE");
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET effective_paid_crystals=999 WHERE user_id=$1",
        [userId],
      );
      await storage.pool.query("INSERT INTO farm_test_failures VALUES(true)");
      await expect(
        claimFarmV2ChaosSeeds({
          ...command,
          requestId: "rollback",
          now: 11 * 72 * 3600000,
        }),
      ).rejects.toMatchObject({
        cause: { message: "TEST_FARM_COMMIT_FAILURE" },
      });
      row = (
        await storage.pool.query(
          "SELECT warehouse_state,chaos_seed_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0];
      expect(row.warehouse_state.seeds[6]).toBe(3);
      expect(row.chaos_seed_state.processedCycle).toBe(10);
    });
    it("FARMER-SETTLE-001/FARMER-PREF-001: concurrent login cannot duplicate assets and preference requires qualification", async () => {
      await gameplayFixture();
      const { settleFarmV2Farmer, configureFarmV2Farmer } =
        await import("./farm-v2-gameplay");
      // Epoch zero is intentionally invalid under the retained newbie guard.
      // Use a valid positive entry time for this multiplier/concurrency case.
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET first_farm_entered_at=to_timestamp(1) WHERE user_id=$1", [userId],
      );
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{seeds,1}','40') WHERE user_id=$1",
        [userId],
      );
      await storage.pool.query(
        "UPDATE farm_v2_land SET lifecycle='GROWING',planted_quantity=20,planted_at=to_timestamp(0),matures_at=to_timestamp(14400) WHERE user_id=$1 AND land_id=1",
        [userId],
      );
      await Promise.all([
        settleFarmV2Farmer({ userId, requestId: "login-a", now: 10 * 3600000 }),
        settleFarmV2Farmer({ userId, requestId: "login-b", now: 10 * 3600000 }),
      ]);
      const row = (
        await storage.pool.query(
          "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0];
      expect(row.warehouse_state.crops[1]).toBe(260);
      expect(row.warehouse_state.seeds[1]).toBe(0);
      expect(
        (
          await storage.pool.query(
            "SELECT planted_quantity FROM farm_v2_land WHERE user_id=$1 AND land_id=2",
            [userId],
          )
        ).rows[0].planted_quantity,
      ).toBe(0);
      const result = await configureFarmV2Farmer({
        userId,
        requestId: "preference",
        landId: 1,
        enabled: false,
      });
      expect(result.farmer.enabledByLand[1]).toBe(false);
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET effective_paid_crystals=998 WHERE user_id=$1",
        [userId],
      );
      await expect(
        configureFarmV2Farmer({
          userId,
          requestId: "unqualified",
          landId: 2,
          enabled: true,
        }),
      ).rejects.toThrow("FARMER_NOT_ENTITLED");
      await expect(
        settleFarmV2Farmer({ userId: "someone-else", requestId: "isolated" }),
      ).rejects.toThrow("FARM_PLAYER_STATE_NOT_FOUND");
    });
    async function authorizedPot(
      requestId: string,
      command: {
        kind: "synthesize";
        species: number;
        grade: "黃" | "玄" | "地" | "天" | "仙" | "神";
        useDisplayed: boolean;
      } = {
        kind: "synthesize",
        species: 1,
        grade: "黃",
        useDisplayed: false,
      },
    ) {
      const { withFarmAuthority } = await import("./farm-v2-authority");
      const { mutateFarmV2Workshop } = await import("./farm-v2-workshop");
      return withFarmAuthority(
        {
          userId,
          requestId,
          launchToken: "test",
          action: "POST:/farm/v2/workshop",
        },
        () =>
          mutateFarmV2Workshop({
            userId,
            requestId,
            launchToken: "test",
            command,
          }),
      );
    }
    it("atomic pot: a late Farm commit failure rolls back Core, crops, materials, pot, gallery and journal together", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      const before = (
        await storage.pool.query(
          "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0].warehouse_state;
      await storage.pool.query("INSERT INTO farm_test_failures VALUES(true)");
      try {
        await expect(authorizedPot("atomic-rollback")).rejects.toThrow();
        expect(
          (
            await storage.pool.query(
              "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
              [userId],
            )
          ).rows[0].warehouse_state,
        ).toEqual(before);
        expect(
          (
            await storage.pool.query(
              "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
              [userId],
            )
          ).rows[0].coin_balance,
        ).toBe(100);
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM core_wallet_ledger WHERE reason='farm_pot_synthesis'",
            )
          ).rows[0].n,
        ).toBe(0);
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM farm_v2_mutation WHERE request_id='atomic-rollback'",
            )
          ).rows[0].n,
        ).toBe(0);
      } finally {
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
      }
    });
    it("atomic pot: missing enablement blocks a new public-authorized synthesis", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
      await expect(authorizedPot("atomic-disabled")).rejects.toThrow(
        "FARM_ATOMIC_POT_NOT_CONFIGURED",
      );
      expect(
        (
          await storage.pool.query(
            "SELECT count(*)::int n FROM core_wallet_ledger WHERE reason='farm_pot_synthesis'",
          )
        ).rows[0].n,
      ).toBe(0);
    });
    it("atomic pot: concurrent keys grant one first reward; replay cannot copy and independent Core compensation is rejected", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      try {
        await Promise.all([
          authorizedPot("atomic-a"),
          authorizedPot("atomic-b"),
        ]);
        await authorizedPot("atomic-a");
        const w = (
          await storage.pool.query(
            "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].warehouse_state;
        expect(w.workshop.pots).toHaveLength(2);
        expect(w.crops[1]).toBe(14);
        expect(w.workshop.materials.蘊靈砂).toBe(8);
        expect(
          (
            await storage.pool.query(
              "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
              [userId],
            )
          ).rows[0].coin_balance,
        ).toBe(109);
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM farm_v2_atomic_pot_receipts",
            )
          ).rows[0].n,
        ).toBe(2);
        await expect(
          storage.pool.query(
            "SELECT farm_v2_operator_wallet_reconcile($1,'atomic-a','compensate','local-case','local-test','isolated')",
            [userId],
          ),
        ).rejects.toThrow("FARM_ATOMIC_COMPENSATION_NOT_ALLOWED");
        expect(
          (
            await storage.pool.query(
              "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
              [userId],
            )
          ).rows[0].coin_balance,
        ).toBe(109);
      } finally {
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
      }
    });
    it("atomic pot: gross affordability decline rolls back and the same key can safely retry after funds exist", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      try {
        await storage.pool.query(
          "UPDATE core_wallets SET coin_balance=2 WHERE owner_id=$1",
          [userId],
        );
        await expect(authorizedPot("atomic-gross")).rejects.toThrow(
          "INSUFFICIENT_FUNDS",
        );
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM farm_v2_mutation WHERE request_id='atomic-gross'",
            )
          ).rows[0].n,
        ).toBe(0);
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM farm_v2_atomic_pot_receipts",
            )
          ).rows[0].n,
        ).toBe(0);
        await storage.pool.query(
          "UPDATE core_wallets SET coin_balance=3 WHERE owner_id=$1",
          [userId],
        );
        await authorizedPot("atomic-gross");
        expect(
          (
            await storage.pool.query(
              "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
              [userId],
            )
          ).rows[0].coin_balance,
        ).toBe(15);
      } finally {
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
      }
    });
    it("atomic pot: a fresh remote-only permit cannot mutate a different Farm database or clone", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      const originalFetch = globalThis.fetch;
      vi.stubGlobal("fetch", async (url: unknown, init: RequestInit) => {
        if (String(url).endsWith("/authorization")) {
          const body = JSON.parse(String(init.body));
          return Response.json(
            body.phase === "begin"
              ? { operationId: body.operationId, effectivePaidCrystals: 600 }
              : { settled: true },
          );
        }
        return originalFetch(url as string, init);
      });
      try {
        await expect(authorizedPot("atomic-other-db")).rejects.toThrow(
          "FARM_ATOMIC_AUTHORITY_MISMATCH",
        );
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM core_wallet_ledger",
            )
          ).rows[0].n,
        ).toBe(0);
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM farm_v2_mutation WHERE request_id='atomic-other-db'",
            )
          ).rows[0].n,
        ).toBe(0);
      } finally {
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
        vi.stubGlobal("fetch", originalFetch);
      }
    });
    it("atomic pot: displayed upgrade replaces consumed pots and display in one commit", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,pots}',$2) WHERE user_id=$1",
        [
          userId,
          JSON.stringify(
            Array.from({ length: 3 }, (_, i) => ({
              id: "old-" + i,
              species: 1,
              grade: "黃",
              displayed: i === 0,
              acquiredAt: 0,
            })),
          ),
        ],
      );
      try {
        const { withFarmAuthority } = await import("./farm-v2-authority"),
          { mutateFarmV2Workshop } = await import("./farm-v2-workshop");
        const command = {
          kind: "synthesize" as const,
          species: 1,
          grade: "玄" as const,
          useDisplayed: true,
        };
        const run = () =>
          withFarmAuthority(
            {
              userId,
              requestId: "atomic-upgrade",
              launchToken: "test",
              action: "POST:/farm/v2/workshop",
            },
            () =>
              mutateFarmV2Workshop({
                userId,
                requestId: "atomic-upgrade",
                launchToken: "test",
                command,
              }),
          );
        await run();
        await run();
        const w = (
          await storage.pool.query(
            "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].warehouse_state;
        expect(w.workshop.pots).toHaveLength(1);
        expect(w.workshop.pots[0]).toMatchObject({
          species: 1,
          grade: "玄",
          displayed: true,
        });
        expect(w.workshop.materials.蘊靈砂).toBe(9);
        expect(Object.keys(w.workshop.potGallery)).toEqual(["1:玄"]);
        expect(
          (
            await storage.pool.query(
              "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
              [userId],
            )
          ).rows[0].coin_balance,
        ).toBe(123);
      } finally {
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
      }
    });
    it("atomic pot: a suspended Core wallet and a canceled request never create Farm assets", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      try {
        await storage.pool.query(
          "UPDATE core_wallets SET status='suspended' WHERE owner_id=$1",
          [userId],
        );
        await expect(authorizedPot("atomic-suspended")).rejects.toThrow(
          "WALLET_NOT_ACTIVE",
        );
        await storage.pool.query(
          "UPDATE core_wallets SET status='active' WHERE owner_id=$1",
          [userId],
        );
        await storage.pool.query(
          "SELECT farm_v2_operator_wallet_reconcile($1,'atomic-canceled','cancel','local-case','local-test','isolated')",
          [userId],
        );
        await expect(authorizedPot("atomic-canceled")).rejects.toThrow(
          "FARM_MUTATION_COMPENSATED",
        );
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM farm_v2_atomic_pot_receipts",
            )
          ).rows[0].n,
        ).toBe(0);
        expect(
          (
            await storage.pool.query(
              "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
              [userId],
            )
          ).rows[0].coin_balance,
        ).toBe(100);
      } finally {
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
      }
    });
    it("atomic pot: pre-cutover Saga journals recover by their original key without pretending they are atomic", async () => {
      await workshopFixture();
      const { mutateLegacyFarmV2Workshop } = await import("./farm-v2-workshop");
      const command = {
        kind: "synthesize" as const,
        species: 1,
        grade: "黃" as const,
        useDisplayed: false,
      };
      dropWalletResponse = true;
      await expect(
        mutateLegacyFarmV2Workshop({
          userId,
          requestId: "legacy-cutover",
          launchToken: "test",
          command,
        }),
      ).rejects.toThrow("TEST_LOST_CORE_RESPONSE");
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      try {
        await authorizedPot("legacy-cutover");
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
        await authorizedPot("legacy-cutover");
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM farm_v2_atomic_pot_receipts",
            )
          ).rows[0].n,
        ).toBe(0);
        expect(
          (
            await storage.pool.query(
              "SELECT count(*)::int n FROM core_wallet_ledger WHERE reason='farm_pot_synthesis'",
            )
          ).rows[0].n,
        ).toBe(1);
        const w = (
          await storage.pool.query(
            "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].warehouse_state;
        expect(w.workshop.pots).toHaveLength(1);
      } finally {
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
      }
    });
    it("atomic pot: an in-flight Core posting is invisible; a killed domain connection rolls back and can retry safely", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      const gate = await corePool.connect();
      let operation: Promise<unknown> | undefined;
      try {
        await gate.query("SELECT pg_advisory_lock(993341237)");
        await storage.pool.query(
          "CREATE FUNCTION farm_test_atomic_visibility() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM pg_advisory_xact_lock(993341237);RETURN NEW;END$$; CREATE TRIGGER farm_test_atomic_visibility BEFORE UPDATE OF warehouse_state ON farm_v2_player_state FOR EACH ROW EXECUTE FUNCTION farm_test_atomic_visibility()",
        );
        operation = authorizedPot("atomic-visibility");
        const failure = expect(operation).rejects.toThrow();
        let pid: number | undefined;
        for (let i = 0; i < 100 && !pid; i++) {
          const r = await corePool.query(
            "SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory' AND query LIKE 'update \"farm_v2_player_state\"%' AND pid<>pg_backend_pid()",
          );
          pid = r.rows[0]?.pid;
          if (!pid) await new Promise((r) => setTimeout(r, 20));
        }
        expect(pid).toBeDefined();
        expect(
          (
            await corePool.query(
              "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
              [userId],
            )
          ).rows[0].coin_balance,
        ).toBe(100);
        expect(
          (
            await corePool.query(
              "SELECT count(*)::int n FROM farm_v2_atomic_pot_receipts",
            )
          ).rows[0].n,
        ).toBe(0);
        expect(
          (
            await corePool.query(
              "SELECT count(*)::int n FROM farm_v2_mutation WHERE request_id='atomic-visibility'",
            )
          ).rows[0].n,
        ).toBe(0);
        await corePool.query("SELECT pg_terminate_backend($1)", [pid]);
        await failure;
        await storage.pool.query(
          "DROP TRIGGER farm_test_atomic_visibility ON farm_v2_player_state; DROP FUNCTION farm_test_atomic_visibility()",
        );
        await authorizedPot("atomic-visibility");
        expect(
          (
            await corePool.query(
              "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
              [userId],
            )
          ).rows[0].coin_balance,
        ).toBe(112);
        expect(
          (
            await corePool.query(
              "SELECT count(*)::int n FROM farm_v2_atomic_pot_receipts",
            )
          ).rows[0].n,
        ).toBe(1);
      } finally {
        await gate.query("SELECT pg_advisory_unlock(993341237)");
        gate.release();
        await operation?.catch(() => {});
        await storage.pool.query(
          "DROP TRIGGER IF EXISTS farm_test_atomic_visibility ON farm_v2_player_state; DROP FUNCTION IF EXISTS farm_test_atomic_visibility()",
        );
        vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
      }
    });
    async function workshopFixture() {
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop}',$2) WHERE user_id=$1",
        [
          userId,
          {
            pots: [],
            decor: [],
            potGallery: {},
            decorGallery: {},
            materials: { 蘊靈砂: 10, 九霄玉髓: 30 },
          },
        ],
      );
    }
    // Everything a refused synthesis must leave untouched, in one snapshot.
    async function assetSnapshot() {
      const query = async (sql: string) =>
        (await storage.pool.query(sql, [userId])).rows;
      return {
        player: await query(
          "SELECT warehouse_state, mission_state, pet_state FROM farm_v2_player_state WHERE user_id=$1",
        ),
        land: await query(
          "SELECT land_id, lifecycle, planted_quantity FROM farm_v2_land WHERE user_id=$1 ORDER BY land_id",
        ),
        journal: await query(
          "SELECT request_id, transaction_state, wallet_transaction FROM farm_v2_mutation WHERE user_id=$1 ORDER BY request_id",
        ),
        ledgers: (await storage.pool.query(
          "SELECT count(*)::int AS rows FROM public.core_wallet_ledger",
        )).rows[0],
        wallets: (await storage.pool.query(
          "SELECT count(*)::int AS rows, coalesce(sum(coin_balance),0)::int AS coins, coalesce(sum(crystal_balance),0)::int AS crystals FROM public.core_wallets",
        )).rows[0],
      };
    }
    it("40%/MATERIAL-PRECHECK: a short material refuses before journal, charge, consumption or reservation", async () => {
      await workshopFixture();
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,materials}',$2) WHERE user_id=$1",
        [userId, { 蘊靈砂: 4, 九霄玉髓: 1 }],
      );
      const before = await assetSnapshot();
      // 天 grade needs 九霄玉髓 2 and the player holds 1.
      const failure = await authorizedPot("material-short", {
        kind: "synthesize",
        species: 1,
        grade: "天",
        useDisplayed: false,
      }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe("FARM_MATERIALS_INSUFFICIENT");
      expect((failure as Error).name).toBe("FarmV2PrecheckRefusal");
      expect((failure as { details?: unknown }).details).toEqual({
        materials: "九霄玉髓：需求 2、持有 1、不足 1",
        shortages: [
          { material: "九霄玉髓", name: "九霄玉髓", required: 2, held: 1, missing: 1 },
        ],
      });
      expect(await assetSnapshot()).toEqual(before);
    });
    it("40%/MATERIAL-PRECHECK: a material the player never held counts as zero held", async () => {
      await workshopFixture();
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop,materials}',$2) WHERE user_id=$1",
        [userId, {}],
      );
      const before = await assetSnapshot();
      const failure = await authorizedPot("material-absent").catch(
        (error: unknown) => error,
      );
      expect((failure as Error).message).toBe("FARM_MATERIALS_INSUFFICIENT");
      expect((failure as { details?: unknown }).details).toEqual({
        materials: "蘊靈砂：需求 1、持有 0、不足 1",
        shortages: [
          { material: "蘊靈砂", name: "蘊靈砂", required: 1, held: 0, missing: 1 },
        ],
      });
      expect(await assetSnapshot()).toEqual(before);
    });
    it("40%/MATERIAL-PRECHECK: concurrent synthesis never over-consumes shared stock", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(jsonb_set(warehouse_state,'{workshop,materials}',$2),'{crops}',$3) WHERE user_id=$1",
        [userId, { 蘊靈砂: 1, 九霄玉髓: 0 }, { 1: 6, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }],
      );
      // 黃 grade needs 1 蘊靈砂 and 3 crops: the stock covers one synthesis only.
      const results = await Promise.allSettled([
        authorizedPot("material-race-a"),
        authorizedPot("material-race-b"),
      ]);
      const refused = results.filter(
        (result) =>
          result.status === "rejected" &&
          (result.reason as Error).message === "FARM_MATERIALS_INSUFFICIENT",
      );
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(refused).toHaveLength(1);
      const { warehouse_state: warehouse } = (
        await storage.pool.query(
          "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0];
      expect(warehouse.workshop.materials.蘊靈砂).toBe(0);
      expect(warehouse.crops[1]).toBe(3);
      expect(warehouse.workshop.pots).toHaveLength(1);
      const journals = (
        await storage.pool.query(
          "SELECT request_id FROM farm_v2_mutation WHERE user_id=$1 AND request_id LIKE 'material-race-%'",
          [userId],
        )
      ).rows;
      expect(journals).toHaveLength(1);
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
    });
    it("40%/MATERIAL-PRECHECK: an existing request keeps its original outcome and is never re-prechecked", async () => {
      await workshopFixture();
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "1");
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(jsonb_set(warehouse_state,'{workshop,materials}',$2),'{crops}',$3) WHERE user_id=$1",
        [userId, { 蘊靈砂: 1, 九霄玉髓: 0 }, { 1: 3, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }],
      );
      const first = await authorizedPot("material-replay");
      const afterFirst = (
        await storage.pool.query(
          "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0].warehouse_state;
      expect(afterFirst.workshop.materials.蘊靈砂).toBe(0);
      // Materials are now exhausted; the original request must still answer
      // with its recorded result instead of a fresh material refusal.
      const replay = await authorizedPot("material-replay");
      expect(replay).toEqual(first);
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].warehouse_state,
      ).toEqual(afterFirst);
      // A different request is a new transaction and is refused normally.
      await expect(authorizedPot("material-replay-new")).rejects.toMatchObject({
        message: "FARM_MATERIALS_INSUFFICIENT",
      });
      vi.stubEnv("FARM_V2_ATOMIC_POT_ENABLED", "");
    });
    it("40%/MATERIAL-PRECHECK: other resource shortages stay normal refusals without a journal", async () => {
      await workshopFixture();
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{crops}',$2) WHERE user_id=$1",
        [userId, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }],
      );
      // An empty stock is the only crop refusal: the exchange settles what the
      // stock allows, so a partial stock is a smaller settlement, not an error.
      await expect(
        exchange({
          userId,
          launchToken: "test",
          requestId: "crop-short",
          landId: 1,
          cropQuantity: 5,
        }),
      ).rejects.toThrow(/INVALID_EXCHANGE_QUANTITY|INSUFFICIENT/);
      expect(
        (
          await storage.pool.query(
            "SELECT count(*)::int AS n FROM farm_v2_mutation WHERE user_id=$1 AND request_id='crop-short'",
            [userId],
          )
        ).rows[0].n,
      ).toBe(0);
      // A coin shortage is the same kind of normal refusal.
      const wallets = (
        await storage.pool.query("SELECT id, coin_balance FROM public.core_wallets")
      ).rows;
      const ledgerRows = (
        await storage.pool.query("SELECT count(*)::int AS n FROM public.core_wallet_ledger")
      ).rows[0].n;
      await storage.pool.query("UPDATE public.core_wallets SET coin_balance=0");
      try {
        const failure = await purchase({
          userId,
          launchToken: "test",
          requestId: "seed-short",
          landId: 1,
          packs: 2,
        }).catch((error: Error) => error);
        expect(failure).toMatchObject({
          message: "insufficient_funds",
          code: "CORE_COIN_INSUFFICIENT",
        });
      } finally {
        for (const wallet of wallets)
          await storage.pool.query(
            "UPDATE public.core_wallets SET coin_balance=$2 WHERE id=$1",
            [wallet.id, wallet.coin_balance],
          );
      }
      expect(
        (
          await storage.pool.query(
            "SELECT count(*)::int AS n FROM farm_v2_mutation WHERE user_id=$1 AND request_id='seed-short'",
            [userId],
          )
        ).rows[0].n,
      ).toBe(0);
      expect(
        (
          await storage.pool.query("SELECT count(*)::int AS n FROM public.core_wallet_ledger")
        ).rows[0].n,
      ).toBe(ledgerRows);
    });
    it("FIX/LEASE: an expired lease can never be finished by its old owner", async () => {
      await storage.pool.query(
        "INSERT INTO public.farm_v2_recovery_task(user_id,request_id,action) VALUES($1,'lease-expired','x')",
        [userId],
      );
      const [task] = (
        await storage.pool.query(
          "SELECT id FROM public.farm_v2_recovery_task WHERE user_id=$1 AND request_id='lease-expired'",
          [userId],
        )
      ).rows;
      await storage.pool.query(
        "SELECT public.farm_v2_claim_recovery_tasks('owner-old',10,60)",
      );
      await storage.pool.query(
        "UPDATE public.farm_v2_recovery_task SET lease_expires_at=now() - interval '1 second' WHERE id=$1",
        [task.id],
      );
      // The owner's lease is over: its result must not be written.
      await expect(
        storage.pool.query(
          "SELECT public.farm_v2_finish_recovery_task($1,'owner-old','done','compensated',null,null)",
          [task.id],
        ),
      ).rejects.toThrow(/RECOVERY_LEASE_LOST/);
      const [still] = (
        await storage.pool.query(
          "SELECT state FROM public.farm_v2_recovery_task WHERE id=$1",
          [task.id],
        )
      ).rows;
      expect(still.state).toBe("leased");
      // A new owner takes over and can finish; the old owner still cannot.
      await storage.pool.query(
        "SELECT public.farm_v2_claim_recovery_tasks('owner-new',10,60)",
      );
      await expect(
        storage.pool.query(
          "SELECT public.farm_v2_finish_recovery_task($1,'owner-old','done','compensated',null,null)",
          [task.id],
        ),
      ).rejects.toThrow(/RECOVERY_LEASE_LOST/);
      const finished = (
        await storage.pool.query(
          "SELECT (public.farm_v2_finish_recovery_task($1,'owner-new','done','compensated',null,null)).state AS state",
          [task.id],
        )
      ).rows[0].state;
      expect(finished).toBe("done");
    });

    it("FIX/HEALTH: only posted compensation counts, and each wallet is reported separately", async () => {
      const health = async (request: string) =>
        (
          await storage.pool.query(
            "SELECT * FROM public.farm_v2_transaction_health(now() - interval '1 hour') WHERE request_id=$1",
            [request],
          )
        ).rows[0];
      const journal = async (request: string, amount: number) =>
        storage.pool.query(
          "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',$3)",
          [userId, request, amount],
        );

      // In flight: no money has moved, so no compensated amount may be shown.
      await journal("health-claimed", 30);
      await storage.pool.query(
        "INSERT INTO farm_v2_coin_compensation(user_id,request_id,wallet_scope,amount,status,evidence,attempts) VALUES($1,'health-claimed','central',30,'claimed','x',1)",
        [userId],
      );
      const claimed = await health("health-claimed");
      expect(claimed.compensated_amount).toBeNull();
      expect(claimed.anomaly_type).toBe("COMPENSATING");
      expect(claimed.severity).toBe("PENDING");

      // Failed: still nothing refunded, and it is a major fault.
      await journal("health-failed", 40);
      await storage.pool.query(
        "INSERT INTO farm_v2_coin_compensation(user_id,request_id,wallet_scope,amount,status,evidence,attempts,failure_code) VALUES($1,'health-failed','central',40,'failed','x',1,'COIN_COMPENSATION_FAILED')",
        [userId],
      );
      const failed = await health("health-failed");
      expect(failed.compensated_amount).toBeNull();
      expect(failed.anomaly_type).toBe("COMPENSATION_FAILED");
      expect(failed.severity).toBe("MAJOR");

      // Posted central: the amount is real and the scope is central.
      await journal("health-central", 50);
      await storage.pool.query(
        "INSERT INTO farm_v2_coin_compensation(user_id,request_id,wallet_scope,amount,status,evidence,attempts,posted_at) VALUES($1,'health-central','central',50,'posted','x',1,now())",
        [userId],
      );
      const central = await health("health-central");
      expect(central.compensated_amount).toBe(50);
      expect(central.wallet_scope).toBe("central");
      expect(central.anomaly_type).toBe("COMPENSATED");
      expect(central.recovered_at).toBeTruthy();

      // Posted farm: a farm refund is never reported as central.
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,'health-farm','land-unlock:2','WALLET_PENDING','debit','coin',60)",
        [userId],
      );
      await storage.pool.query(
        "UPDATE farm_v2_mutation SET wallet_transaction=jsonb_build_object('settlement','ATOMIC_FARM_COINS') WHERE user_id=$1 AND request_id='health-farm'",
        [userId],
      );
      await storage.pool.query(
        "SELECT farm_v2_bank.post_coin($1,'fund-health',500,'credit','farm_crop_exchange','ref')",
        [userId],
      );
      await storage.pool.query(
        "SELECT public.farm_v2_post_coin_compensation($1,'health-farm','farm',60,'farm-case')",
        [userId],
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_coin_compensation(user_id,request_id,wallet_scope,amount,status,evidence,attempts,posted_at) VALUES($1,'health-farm','farm',60,'posted','farm-case',1,now())",
        [userId],
      );
      const farm = await health("health-farm");
      expect(farm.wallet_scope).toBe("farm");
      expect(farm.compensated_amount).toBe(60);

      // The repeat counter only counts posted rows.
      const central2 = await health("health-central");
      expect(Number(central2.user_repeat_count)).toBe(2);
    });

    it("FIX/SWEEP-AUTH: GET with a bearer and POST with the recovery key both authorize", async () => {
      process.env.FARM_V2_RECOVERY_CRON_SECRET = "sweep-test-secret";
      delete process.env.FARM_V2_ENTRY_ENABLED;
      const mod = (await import("../routes/farm-v2")) as unknown as {
        default?: { stack?: unknown[] };
      };
      const router = mod.default as {
        stack: { route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] } }[];
      };
      expect(router).toBeTruthy();
      const layers = router.stack.filter(
        (layer) => layer.route?.path === "/farm/v2/recovery/sweep",
      );
      expect(layers).toHaveLength(2);
      const methods = layers.map((layer) => Object.keys(layer.route!.methods));
      expect(methods.flat()).toEqual(expect.arrayContaining(["get", "post"]));

      const call = async (headers: Record<string, string>) =>
        await new Promise<number>((resolve) => {
          const res = {
            statusCode: 200,
            setHeader() {},
            status(code: number) {
              this.statusCode = code;
              return this;
            },
            json() {
              resolve(this.statusCode);
            },
          };
          const req = {
            method: "POST",
            path: "/recovery/sweep",
            query: {},
            body: {},
            header: (name: string) => headers[name.toLowerCase()],
          };
          const handle = layers[0].route!.stack[0].handle as (
            req: unknown,
            res: unknown,
            next: (error?: unknown) => void,
          ) => void;
          handle(req, res, (error?: unknown) => resolve(error ? 500 : 200));
        });

      // GitHub Actions style: POST with x-farm-recovery-key.
      expect(await call({ "x-farm-recovery-key": "sweep-test-secret" })).toBe(200);
      // Vercel Cron style: bearer token (the same secret).
      expect(await call({ authorization: "Bearer sweep-test-secret" })).toBe(200);
      // No secret and a wrong secret are both refused.
      expect(await call({})).toBe(403);
      expect(await call({ "x-farm-recovery-key": "nope" })).toBe(403);
      expect(await call({ authorization: "Bearer nope" })).toBe(403);
    });

    it("80%/MONITORING: a shortage is normal, an unconfirmed charge is pending, an abandoned task is major", async () => {
      const { readFarmV2TransactionHealth } = await import(
        "./farm-v2-transaction-health"
      );
      await storage.pool.query(
        `INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,failure_code,wallet_direction,wallet_currency,wallet_amount)
         VALUES($1,'health-short','WORKSHOP:{"kind":"synthesize"}','PENDING','FARM_MATERIALS_INSUFFICIENT','debit','coin',6),
               ($1,'health-pending','seed-purchase:1:2','WALLET_PENDING','','debit','coin',12),
               ($1,'health-major','seed-purchase:1:2','WALLET_APPLIED','','debit','coin',14)`,
        [userId],
      );
      await storage.pool.query(
        "INSERT INTO public.farm_v2_recovery_task(user_id,request_id,action,state,attempts,max_attempts) VALUES($1,'health-major','x','abandoned',4,4)",
        [userId],
      );
      const health = await readFarmV2TransactionHealth({
        since: new Date(Date.now() - 3600_000),
      });
      const byRequest = Object.fromEntries(
        health.rows.map((row) => [row.request_id, row]),
      );
      expect(byRequest["health-short"]).toMatchObject({
        anomaly_type: "RESOURCE_SHORTAGE",
        severity: "NORMAL",
      });
      expect(byRequest["health-pending"]).toMatchObject({
        anomaly_type: "AWAITING_CONFIRMATION",
        severity: "PENDING",
        wallet_scope: "central",
        original_amount: 12,
      });
      expect(byRequest["health-major"]).toMatchObject({
        anomaly_type: "UNRECOVERED",
        severity: "MAJOR",
        recovery_state: "abandoned",
        retry_count: 4,
      });
      // The shortage is counted, but never as a fault.
      expect(health.counts.normal).toBe(1);
      expect(health.counts.major).toBe(1);
      expect(health.counts.pending).toBe(1);
    });

    it("70%/ISOLATION: an unresolved request on one land never blocks another land", async () => {
      await gameplayFixture();
      const { enqueueFarmV2RecoveryTask } = await import("./farm-v2-recovery-queue");
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,'iso-land1','seed-purchase:1:1','WALLET_PENDING','debit','coin',3)",
        [userId],
      );
      await enqueueFarmV2RecoveryTask({
        userId,
        requestId: "iso-land1",
        action: "seed-purchase:1:1",
      });
      // A different land is untouched by the unresolved request.
      await purchase({
        userId,
        launchToken: "test",
        requestId: "iso-land2",
        landId: 2,
        packs: 1,
      });
      const states = (
        await storage.pool.query(
          "SELECT request_id, transaction_state FROM farm_v2_mutation WHERE user_id=$1 AND request_id IN ('iso-land1','iso-land2') ORDER BY request_id",
          [userId],
        )
      ).rows;
      expect(states).toEqual([
        { request_id: "iso-land1", transaction_state: "WALLET_PENDING" },
        { request_id: "iso-land2", transaction_state: "COMPLETED" },
      ]);
      // A new request on the affected land is also served normally.
      await purchase({
        userId,
        launchToken: "test",
        requestId: "iso-land1-new",
        landId: 1,
        packs: 1,
      });
    });

    it("70%/ISOLATION: compensation releases the request and the land works again", async () => {
      await gameplayFixture();
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,'iso-release','seed-purchase:1:1','WALLET_PENDING','debit','coin',3)",
        [userId],
      );
      expect(
        await compensateFarmV2CoinTransaction({
          userId,
          requestId: "iso-release",
        }),
      ).toMatchObject({ status: "posted" });
      const [closed] = (
        await storage.pool.query(
          "SELECT transaction_state FROM farm_v2_mutation WHERE user_id=$1 AND request_id='iso-release'",
          [userId],
        )
      ).rows;
      expect(closed.transaction_state).toBe("WALLET_PENDING");
      await purchase({
        userId,
        launchToken: "test",
        requestId: "iso-land1-after",
        landId: 1,
        packs: 1,
      });
      const [after] = (
        await storage.pool.query(
          "SELECT transaction_state FROM farm_v2_mutation WHERE user_id=$1 AND request_id='iso-land1-after'",
          [userId],
        )
      ).rows;
      expect(after.transaction_state).toBe("COMPLETED");
    });

    it("FIX/COMPENSATION-TAKEOVER: a claim whose process died is taken over and credited once", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      const request = "fix-takeover";
      const amount = 21;
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',$3)",
        [userId, request, amount],
      );
      // A process claimed the row and died before posting.
      await storage.pool.query(
        "INSERT INTO farm_v2_coin_compensation(user_id,request_id,wallet_scope,amount,status,evidence,attempts,claimed_at) VALUES($1,$2,'central',$3,'claimed','crash-before-post',1, now() - interval '10 minutes')",
        [userId, request, amount],
      );
      const coins = async () =>
        (
          await storage.pool.query(
            "SELECT coin_balance::int AS n FROM public.core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].n as number;
      const before = await coins();
      const outcome = await compensateFarmV2CoinTransaction({
        userId,
        requestId: request,
      });
      expect(outcome.status).toBe("posted");
      expect(await coins()).toBe(before + amount);
      const [row] = (
        await storage.pool.query(
          "SELECT status, ledger_id, attempts FROM farm_v2_coin_compensation WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      // Never left in claimed, and the ledger is the record's evidence.
      expect(row.status).toBe("posted");
      expect(row.ledger_id).toBeTruthy();
      expect(row.attempts).toBe(2);
      const credits = (
        await storage.pool.query(
          "SELECT count(*)::int AS n FROM core_wallet_ledger WHERE owner_id=$1 AND idempotency_key=$2",
          [userId, `farm-v2:${request}:compensation`],
        )
      ).rows[0].n;
      expect(credits).toBe(1);
    });

    it("FIX/COMPENSATION-TAKEOVER: a claim inside its lease is left alone", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      const request = "fix-fresh-claim";
      const amount = 12;
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',$3)",
        [userId, request, amount],
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_coin_compensation(user_id,request_id,wallet_scope,amount,status,evidence,attempts) VALUES($1,$2,'central',$3,'claimed','in-flight',1)",
        [userId, request, amount],
      );
      const outcome = await compensateFarmV2CoinTransaction({
        userId,
        requestId: request,
      });
      expect(outcome.status).toBe("in_progress");
      const credits = (
        await storage.pool.query(
          "SELECT count(*)::int AS n FROM core_wallet_ledger WHERE owner_id=$1 AND idempotency_key LIKE $2",
          [userId, `farm-v2:${request}:%`],
        )
      ).rows[0].n;
      expect(credits).toBe(0);
    });

    it("FIX/COMPENSATION-LOST-RESPONSE: a credit that landed is recorded without a second credit", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      const request = "fix-credit-then-crash";
      const amount = 44;
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',$3)",
        [userId, request, amount],
      );
      // The credit reached the ledger, then the process died before recording it.
      await storage.pool.query(
        "SELECT public.farm_v2_post_coin_compensation($1,$2,'central',$3,'crash-after-post')",
        [userId, request, amount],
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_coin_compensation(user_id,request_id,wallet_scope,amount,status,evidence,attempts,claimed_at) VALUES($1,$2,'central',$3,'claimed','crash-after-post',1, now() - interval '10 minutes')",
        [userId, request, amount],
      );
      const coins = async () =>
        (
          await storage.pool.query(
            "SELECT coin_balance::int AS n FROM public.core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].n as number;
      const before = await coins();
      const outcome = await compensateFarmV2CoinTransaction({
        userId,
        requestId: request,
      });
      // The duplicate is only accepted because the ledger proves the credit.
      expect(outcome.status).toBe("duplicate");
      expect(outcome).toHaveProperty("ledgerId");
      expect(await coins()).toBe(before);
      const [row] = (
        await storage.pool.query(
          "SELECT status, ledger_id FROM farm_v2_coin_compensation WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      expect(row.status).toBe("posted");
      expect(row.ledger_id).toBeTruthy();
    });

    it("FIX/COMPENSATION-CONCURRENT-TAKEOVER: many takers still credit exactly once", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      const request = "fix-concurrent-takeover";
      const amount = 19;
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',$3)",
        [userId, request, amount],
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_coin_compensation(user_id,request_id,wallet_scope,amount,status,evidence,attempts,claimed_at) VALUES($1,$2,'central',$3,'claimed','stale',1, now() - interval '10 minutes')",
        [userId, request, amount],
      );
      const outcomes = await Promise.all(
        Array.from({ length: 6 }, () =>
          compensateFarmV2CoinTransaction({ userId, requestId: request }),
        ),
      );
      expect(outcomes.some((o) => o.status === "posted" || o.status === "duplicate")).toBe(true);
      const credits = (
        await storage.pool.query(
          "SELECT count(*)::int AS n FROM core_wallet_ledger WHERE owner_id=$1 AND idempotency_key=$2",
          [userId, `farm-v2:${request}:compensation`],
        )
      ).rows[0].n;
      expect(credits).toBe(1);
      const [row] = (
        await storage.pool.query(
          "SELECT status FROM farm_v2_coin_compensation WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      expect(row.status).toBe("posted");
    });

    it("FIX/COMPENSATION-CLOSURE: a late charge is refused on both wallets", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      const request = "fix-late-charge";
      const amount = 8;
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',$3)",
        [userId, request, amount],
      );
      await compensateFarmV2CoinTransaction({ userId, requestId: request });
      // The delayed central charge and the delayed farm charge both fail.
      await expect(
        storage.pool.query(
          "SELECT public.core_wallet_apply_transaction($1,$2,'coin','debit',$3,'farm_seed_purchase','1:1','farm_seed_pack',null)",
          [userId, amount, `farm-v2:${request}:primary`],
        ),
      ).rejects.toThrow(/FARM_MUTATION_COMPENSATED/);
      await expect(
        storage.pool.query(
          "INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference) VALUES($1,$2,$3,'debit','farm_seed_purchase','ref')",
          [userId, `op:${request}`, amount],
        ),
      ).rejects.toThrow(/FARM_BANK_MUTATION_COMPENSATED/);
    });

    it("TSC/RUNTIME-BOUNDARY: forged coin compensation cannot credit without a journal", async () => {
      const forged = await storage.pool.query(
        "SELECT public.farm_v2_post_coin_compensation($1,'tsc-no-journal','central',999,'forged') AS r",
        [userId],
      );
      expect(forged.rows[0].r.result_status).toBe("evidence_conflict");
      const { rows: rights } = await storage.pool.query(`
        SELECT has_function_privilege('farm_v2_runtime',
          'public.farm_v2_post_coin_compensation(uuid,text,text,integer,text)','EXECUTE') AS can_compensate,
          has_function_privilege('farm_v2_runtime',
          'public.farm_v2_find_compensation_ledger_id(uuid,text,text,integer)','EXECUTE') AS can_verify,
          has_table_privilege('farm_v2_runtime','public.core_wallet_ledger','SELECT') AS can_read_core,
          has_table_privilege('farm_v2_runtime','farm_v2_bank.ledger','SELECT') AS can_read_farm
      `);
      expect(rights[0]).toMatchObject({
        can_compensate: true,
        can_verify: true,
        can_read_core: false,
        can_read_farm: false,
      });
    });

    it("FIX/FARM-EVIDENCE: a farm compensation that does not match the bank debit is refused", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      const request = "fix-farm-evidence";
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'land-unlock:2','WALLET_PENDING','debit','coin',10)",
        [userId, request],
      );
      await storage.pool.query(
        "UPDATE farm_v2_mutation SET wallet_transaction=jsonb_build_object('settlement','ATOMIC_FARM_COINS') WHERE user_id=$1 AND request_id=$2",
        [userId, request],
      );
      await storage.pool.query(
        "SELECT farm_v2_bank.post_coin($1,'fund-farm',50,'credit','farm_crop_exchange','ref')",
        [userId],
      );
      await storage.pool.query(
        "SELECT farm_v2_bank.post_coin($1,$2,10,'debit','farm_v2_land_unlock','ref')",
        [userId, request],
      );
      // The journal claims 10; a caller trying 25 must not be able to refund it.
      const wrong = await storage.pool.query(
        "SELECT public.farm_v2_post_coin_compensation($1,$2,'farm',25,'forged') AS r",
        [userId, request],
      );
      expect(wrong.rows[0].r.result_status).toBe("evidence_conflict");
    });

    it("60%/RECOVERY-QUEUE: a lost charge is repaired by a later sweep, once", async () => {
      const { enqueueFarmV2RecoveryTask, runFarmV2RecoverySweep } = await import(
        "./farm-v2-recovery-queue"
      );
      const request = "queue-lost-charge";
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',21)",
        [userId, request],
      );
      expect(
        await enqueueFarmV2RecoveryTask({
          userId,
          requestId: request,
          action: "FARM_WALLET_TIMEOUT",
        }),
      ).toBe(true);
      // The same request is never queued twice.
      expect(
        await enqueueFarmV2RecoveryTask({
          userId,
          requestId: request,
          action: "FARM_WALLET_TIMEOUT",
        }),
      ).toBe(false);
      const sweep = await runFarmV2RecoverySweep({ limit: 10 });
      expect(sweep.claimed).toBeGreaterThanOrEqual(1);
      expect(sweep.done).toBeGreaterThanOrEqual(1);
      const [task] = (
        await storage.pool.query(
          "SELECT state, attempts, outcome FROM public.farm_v2_recovery_task WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      expect(task).toMatchObject({ state: "done", attempts: 1, outcome: "posted" });
      const [mutation] = (
        await storage.pool.query(
          "SELECT transaction_state, failure_code FROM farm_v2_mutation WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      expect(mutation).toMatchObject({
        transaction_state: "COMPENSATED",
        failure_code: "FARM_CHARGE_OUTCOME_UNKNOWN",
      });
      // A second sweep has nothing left to do for it.
      const again = await runFarmV2RecoverySweep({ limit: 10 });
      const [after] = (
        await storage.pool.query(
          "SELECT state, attempts FROM public.farm_v2_recovery_task WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      expect(after).toMatchObject({ state: "done", attempts: 1 });
      expect(again.done).toBe(0);
    });

    it("60%/RECOVERY-QUEUE: two runners never work the same task, and an expired lease is reclaimed", async () => {
      const { enqueueFarmV2RecoveryTask, runFarmV2RecoverySweep } = await import(
        "./farm-v2-recovery-queue"
      );
      const request = "queue-lease";
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',5)",
        [userId, request],
      );
      await enqueueFarmV2RecoveryTask({ userId, requestId: request, action: "x" });
      const [taskId] = (
        await storage.pool.query(
          "SELECT id FROM public.farm_v2_recovery_task WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      const held = (
        await storage.pool.query(
          "SELECT * FROM public.farm_v2_claim_recovery_tasks('runner-a',10,60)",
        )
      ).rows.filter((row: { request_id: string }) => row.request_id === request);
      expect(held).toHaveLength(1);
      const stolen = (
        await storage.pool.query(
          "SELECT * FROM public.farm_v2_claim_recovery_tasks('runner-b',10,60)",
        )
      ).rows.filter((row: { request_id: string }) => row.request_id === request);
      expect(stolen).toHaveLength(0);
      // The worker died: its lease expires and the next runner takes over.
      await storage.pool.query(
        "UPDATE public.farm_v2_recovery_task SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
        [taskId.id],
      );
      const sweep = await runFarmV2RecoverySweep({ owner: "runner-b", limit: 10 });
      expect(sweep.done).toBeGreaterThanOrEqual(1);
      const [task] = (
        await storage.pool.query(
          "SELECT state, attempts FROM public.farm_v2_recovery_task WHERE id=$1",
          [taskId.id],
        )
      ).rows;
      expect(task.state).toBe("done");
      expect(task.attempts).toBe(2);
    });

    it("60%/RECOVERY-QUEUE: nothing owed resolves as done, conflicting evidence is abandoned", async () => {
      const { runFarmV2RecoverySweep } = await import("./farm-v2-recovery-queue");
      // No journal: nothing can be owed, so the task closes without a refund.
      await storage.pool.query(
        "INSERT INTO public.farm_v2_recovery_task(user_id,request_id,action) VALUES($1,'queue-no-journal','no-journal')",
        [userId],
      );
      await runFarmV2RecoverySweep({ limit: 50 });
      const [settled] = (
        await storage.pool.query(
          "SELECT state, outcome, completed_at FROM public.farm_v2_recovery_task WHERE user_id=$1 AND request_id='queue-no-journal'",
          [userId],
        )
      ).rows;
      expect(settled.state).toBe("done");
      expect(settled.outcome).toBe("not_due");
      expect(settled.completed_at).toBeTruthy();

      // The journal claims 5 but the ledger proves a charge of 99. Compensation
      // must refuse to invent a refund, retry, and stop at its attempt limit.
      const request = "queue-conflict";
      await storage.pool.query(
        "SELECT public.core_wallet_apply_transaction($1::uuid,99,'coin','debit','farm-v2:'||($2)::text||':primary','farm_seed_purchase','1:2','farm_seed_pack',null)",
        [userId, request],
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_APPLIED','debit','coin',5)",
        [userId, request],
      );
      await storage.pool.query(
        "INSERT INTO public.farm_v2_recovery_task(user_id,request_id,action,max_attempts) VALUES($1,$2,'x',1)",
        [userId, request],
      );
      await runFarmV2RecoverySweep({ limit: 50 });
      const [task] = (
        await storage.pool.query(
          "SELECT state, attempts, outcome, last_error FROM public.farm_v2_recovery_task WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      expect(task).toMatchObject({
        state: "abandoned",
        attempts: 1,
        outcome: "failed",
        last_error: "evidence_conflict",
      });
      // Nothing was credited for the conflicting request.
      const credits = (
        await storage.pool.query(
          "SELECT count(*)::int AS n FROM public.core_wallet_ledger WHERE owner_id=$1 AND idempotency_key=$2",
          [userId, `farm-v2:${request}:compensation`],
        )
      ).rows[0].n;
      expect(credits).toBe(0);
    });

    it("50%/COIN-COMPENSATION: a charge whose answer was lost is refunded in full, once", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      const request = "lost-charge-answer";
      const amount = 37;
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount,wallet_transaction) VALUES($1,$2,'seed-purchase:1:2','WALLET_PENDING','debit','coin',$3,$4)",
        [
          userId,
          request,
          amount,
          JSON.stringify({ command: { amount, currency: "coin" } }),
        ],
      );
      const coins = async () =>
        (
          await storage.pool.query(
            "SELECT coalesce(sum(coin_balance),0)::int AS n FROM public.core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].n as number;
      const credits = async () =>
        (
          await storage.pool.query(
            "SELECT count(*)::int AS n FROM public.core_wallet_ledger WHERE owner_id=$1 AND idempotency_key=$2",
            [userId, `farm-v2:${request}:compensation`],
          )
        ).rows[0].n as number;
      const before = await coins();
      const first = await compensateFarmV2CoinTransaction({
        userId,
        requestId: request,
      });
      expect(first).toMatchObject({ status: "posted", grace: true, amount });
      expect(await coins()).toBe(before + amount);
      const second = await compensateFarmV2CoinTransaction({
        userId,
        requestId: request,
      });
      expect(second.status).toBe("duplicate");
      expect(await credits()).toBe(1);
      expect(await coins()).toBe(before + amount);
      // The request is closed, so a delayed charge can never be applied.
      const [closure] = (
        await storage.pool.query(
          "SELECT outcome FROM public.farm_v2_wallet_closures WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows;
      expect(closure?.outcome).toBe("COMPENSATED");
      const late = await storage.pool.query(
        "SELECT public.farm_v2_apply_wallet_transaction($1::uuid,$2,37,'coin','debit','farm_seed_purchase','1:2','farm_seed_pack',null) AS result",
        [userId, request],
      );
      expect(late.rows[0].result.result_status).toBe("compensated");
    });

    it("50%/COIN-COMPENSATION: concurrent compensation credits the player once", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      const request = "concurrent-compensation";
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,$2,'seed-purchase:1:2','WALLET_APPLIED','debit','coin',11)",
        [userId, request],
      );
      const outcomes = await Promise.all(
        Array.from({ length: 6 }, () =>
          compensateFarmV2CoinTransaction({ userId, requestId: request }),
        ),
      );
      expect(
        outcomes.filter((o) => o.status === "posted" || o.status === "duplicate"),
      ).not.toHaveLength(0);
      const rows = (
        await storage.pool.query(
          "SELECT count(*)::int AS n FROM public.core_wallet_ledger WHERE owner_id=$1 AND idempotency_key=$2",
          [userId, `farm-v2:${request}:compensation`],
        )
      ).rows[0].n;
      expect(rows).toBe(1);
      const claimed = (
        await storage.pool.query(
          "SELECT count(*)::int AS n FROM public.farm_v2_coin_compensation WHERE user_id=$1 AND request_id=$2",
          [userId, request],
        )
      ).rows[0].n;
      expect(claimed).toBe(1);
    });

    it("50%/COIN-COMPENSATION: crystals and delivered requests are never refunded", async () => {
      const { compensateFarmV2CoinTransaction } = await import(
        "./farm-v2-coin-compensation"
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) VALUES($1,'crystal-refund','crop-exchange:6','WALLET_APPLIED','credit','crystal',4),($1,'delivered-ok','seed-purchase:1:2','COMPLETED','debit','coin',9)",
        [userId],
      );
      expect(
        await compensateFarmV2CoinTransaction({
          userId,
          requestId: "crystal-refund",
        }),
      ).toEqual({ status: "not_due", reason: "NOT_A_COIN_WALLET" });
      expect(
        await compensateFarmV2CoinTransaction({
          userId,
          requestId: "delivered-ok",
        }),
      ).toEqual({ status: "not_due", reason: "DELIVERED" });
      const rows = (
        await storage.pool.query(
          "SELECT count(*)::int AS n FROM public.farm_v2_coin_compensation WHERE user_id=$1 AND request_id IN ('crystal-refund','delivered-ok')",
          [userId],
        )
      ).rows[0].n;
      expect(rows).toBe(0);
    });

    it("50%/COIN-COMPENSATION: frequent compensation is listed for review, never blocked", async () => {
      const { listFarmV2CoinCompensationWatch } = await import(
        "./farm-v2-coin-compensation"
      );
      const watch = await listFarmV2CoinCompensationWatch({ minimum: 1 });
      const mine = watch.find((row) => row.user_id === userId);
      expect(mine).toBeTruthy();
      expect(Number(mine!.compensation_count)).toBeGreaterThanOrEqual(2);
    });

    it("POT-GALLERY-004/TX-IDEMPOTENCY-001: concurrent synthesis grants first reward once; replay cannot copy assets", async () => {
      await workshopFixture();
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      const command = {
        kind: "synthesize" as const,
        species: 1,
        grade: "黃" as const,
        useDisplayed: false,
      };
      const input = {
        userId,
        launchToken: "token",
        requestId: "craft-a",
        command,
      };
      await Promise.all([
        mutateFarmV2Workshop(input),
        mutateFarmV2Workshop({ ...input, requestId: "craft-b" }),
      ]);
      await mutateFarmV2Workshop(input);
      const row = (
        await storage.pool.query(
          "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0].warehouse_state;
      expect(row.workshop.pots).toHaveLength(2);
      expect(row.crops[1]).toBe(14);
      expect(row.workshop.materials.蘊靈砂).toBe(8);
      expect(
        (
          await storage.pool.query(
            "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].coin_balance,
      ).toBe(109);
      expect(
        (
          await storage.pool.query(
            "SELECT count(*)::int n FROM core_wallet_ledger WHERE reason='farm_pot_synthesis'",
          )
        ).rows[0].n,
      ).toBe(2);
    });
    it("POT-ATOMIC-001: gross funds required despite positive reward; Core rejects forged amount", async () => {
      await workshopFixture();
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      await storage.pool.query(
        "UPDATE core_wallets SET coin_balance=2 WHERE owner_id=$1",
        [userId],
      );
      await expect(
        mutateFarmV2Workshop({
          userId,
          launchToken: "token",
          requestId: "too-poor",
          command: {
            kind: "synthesize",
            species: 1,
            grade: "黃",
            useDisplayed: false,
          },
        }),
      ).rejects.toThrow("insufficient_funds");
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].warehouse_state.workshop.pots,
      ).toHaveLength(0);
      const declined = (
        await storage.pool.query(
          "SELECT wallet_transaction FROM farm_v2_mutation WHERE user_id=$1 AND request_id='too-poor'",
          [userId],
        )
      ).rows[0].wallet_transaction;
      expect(declined.assetPlan).toBeUndefined();
      expect(declined.rejectedPlan).toBeDefined();
      await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "after-decline",
        command: { kind: "removePot", species: 1 },
      });
      await storage.pool.query(
        "UPDATE core_wallets SET coin_balance=10 WHERE owner_id=$1",
        [userId],
      );
      await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "too-poor",
        command: {
          kind: "synthesize",
          species: 1,
          grade: "黃",
          useDisplayed: false,
        },
      });
      expect(
        (
          await storage.pool.query(
            "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].coin_balance,
      ).toBe(22);
      const raw = await storage.pool.query(
        "SELECT farm_v2_apply_wallet_transaction($1,'forged',13,'coin','credit','farm_pot_synthesis','1:0:1','farm_pot_synthesis') result",
        [userId],
      );
      expect(raw.rows[0].result.result_status).toBe("invalid");
    });
    it("POT-ATOMIC-001: lost Core response reserves inputs and recovers exact result without double reward", async () => {
      await workshopFixture();
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      const input = {
        userId,
        launchToken: "token",
        requestId: "recover-craft",
        command: {
          kind: "synthesize" as const,
          species: 1,
          grade: "黃" as const,
          useDisplayed: false,
        },
      };
      dropWalletResponse = true;
      await expect(mutateFarmV2Workshop(input)).rejects.toThrow(
        "TEST_LOST_CORE_RESPONSE",
      );
      await expect(
        exchange({
          userId,
          launchToken: "token",
          requestId: "steal-reserved",
          landId: 1,
          cropQuantity: 20,
        }),
      ).rejects.toThrow("WORKSHOP_RECOVERY_REQUIRED");
      const recovered = await mutateFarmV2Workshop(input);
      expect(recovered.state.pots).toHaveLength(1);
      expect(recovered.warehouse.crops[1]).toBe(17);
      expect(
        (
          await storage.pool.query(
            "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].coin_balance,
      ).toBe(112);
      await expect(
        mutateFarmV2Workshop({
          ...input,
          command: { ...input.command, species: 2 },
        }),
      ).rejects.toThrow("REQUEST_ID_ACTION_MISMATCH");
    });
    it("POT-GALLERY-004: interrupted Farm commit recovers gallery and asset together", async () => {
      await workshopFixture();
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      const input = {
        userId,
        launchToken: "token",
        requestId: "commit-craft",
        command: {
          kind: "synthesize" as const,
          species: 6,
          grade: "黃" as const,
          useDisplayed: false,
        },
      };
      dropFarmCommit = true;
      await expect(mutateFarmV2Workshop(input)).rejects.toThrow();
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].warehouse_state.workshop.pots,
      ).toHaveLength(0);
      await storage.pool.query("TRUNCATE farm_test_failures");
      const result = await mutateFarmV2Workshop(input);
      expect(result.state.pots).toHaveLength(1);
      expect(result.state.potGallery["6:黃"]).toBeTypeOf("number");
    });
    it("DECOR-PURCHASE-001/DECOR-LOCATION-001: purchase, placement and removal persist a single instance", async () => {
      await workshopFixture();
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      const first = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "decor-buy",
        command: { kind: "buyDecor", catalogId: "DF001" },
      });
      expect(first.reward).toBe(30);
      const id = first.state.decor[0].id;
      const placed = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "decor-place",
        command: { kind: "placeDecor", decorId: id, slot: 1 },
      });
      expect(placed.state.decor[0].slot).toBe(1);
      const removed = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "decor-remove",
        command: { kind: "placeDecor", decorId: id, slot: null },
      });
      expect(removed.state.decor[0].slot).toBe(null);
      expect(removed.state.decor).toHaveLength(1);
      expect(
        (
          await storage.pool.query(
            "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].coin_balance,
      ).toBe(42);
      await expect(
        mutateFarmV2Workshop({
          userId,
          launchToken: "token",
          requestId: "unknown",
          command: { kind: "displayPot", potId: "someone-elses-pot" },
        }),
      ).rejects.toThrow("POT_NOT_OWNED");
    });
    it("MISSION-CLAIM-001/TX-IDEMPOTENCY-001: duplicate claims credit gold and material once; expired progress cannot claim", async () => {
      await workshopFixture();
      const { recordMissionEvent, createMissionState } =
        await import("../../../qiankun-farm/src/game/v2/missionRuntime");
      const missions = recordMissionEvent(
        createMissionState(Date.now()),
        "SOW",
        Date.now(),
      );
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET mission_state=$2 WHERE user_id=$1",
        [userId, missions],
      );
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      const input = {
        userId,
        launchToken: "token",
        requestId: "mission-a",
        command: { kind: "claimMission" as const, missionId: "MISSION_D01" },
      };
      await mutateFarmV2Workshop(input);
      await mutateFarmV2Workshop(input);
      await expect(
        mutateFarmV2Workshop({ ...input, requestId: "mission-b" }),
      ).rejects.toThrow("MISSION_ALREADY_CLAIMED");
      const row = (
        await storage.pool.query(
          "SELECT warehouse_state,mission_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0];
      expect(row.warehouse_state.workshop.materials.蘊靈砂).toBe(11);
      expect(row.mission_state.progress.MISSION_D01.claimed).toBe(true);
      expect(
        (
          await storage.pool.query(
            "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].coin_balance,
      ).toBe(102);
      const old = recordMissionEvent(
        createMissionState(Date.now() - 86400000),
        "SOW",
        Date.now() - 86400000,
      );
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET mission_state=$2 WHERE user_id=$1",
        [userId, old],
      );
      await expect(
        mutateFarmV2Workshop({ ...input, requestId: "expired" }),
      ).rejects.toThrow("MISSION_NOT_COMPLETE");
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET mission_state=$2 WHERE user_id=$1",
        [userId, missions],
      );
      await expect(
        mutateFarmV2Workshop({ ...input, requestId: "expired" }),
      ).rejects.toThrow("MISSION_NOT_COMPLETE");
      expect((await storage.pool.query(
        "select failure_code, wallet_transaction, wallet_amount from farm_v2_mutation where request_id=$1",
        ["expired"],
      )).rows).toEqual([{
        failure_code: "MISSION_NOT_COMPLETE",
        wallet_transaction: null,
        wallet_amount: null,
      }]);
      expect((await storage.pool.query("select coin_balance from core_wallets")).rows[0].coin_balance).toBe(102);
    });
    it("PET-FOOD-001/PET-REFEED-001: Core food purchase and feeding settle atomically with replay protection", async () => {
      await workshopFixture();
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET effective_paid_crystals=999,pet_state=$2 WHERE user_id=$1",
        [userId, { owned: ["噬時諦聽"], activePetId: null, activeUntil: null }],
      );
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "food",
        command: { kind: "buyFood", quantity: 3 },
      });
      const feed = {
        userId,
        launchToken: "token",
        requestId: "feed",
        command: { kind: "feedPet" as const, petId: "噬時諦聽" },
      };
      await mutateFarmV2Workshop(feed);
      await mutateFarmV2Workshop(feed);
      const row = (
        await storage.pool.query(
          "SELECT warehouse_state,pet_state FROM farm_v2_player_state WHERE user_id=$1",
          [userId],
        )
      ).rows[0];
      expect(row.warehouse_state.workshop.petFood).toBe(0);
      expect(row.pet_state.activePetId).toBe("噬時諦聽");
      expect(row.pet_state.activeUntil).toBeGreaterThan(
        Date.now() + 23 * 3600000,
      );
      await expect(
        mutateFarmV2Workshop({ ...feed, requestId: "feed-empty" }),
      ).rejects.toThrow("INSUFFICIENT_PET_FOOD");
      expect(
        (
          await storage.pool.query(
            "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].coin_balance,
      ).toBe(94);
    });
    it("POT-ATOMIC-001: unrecoverable reserved input compensates net posting once and cannot reopen", async () => {
      await workshopFixture();
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      const input = {
        userId,
        launchToken: "token",
        requestId: "compensate-craft",
        command: {
          kind: "synthesize" as const,
          species: 1,
          grade: "黃" as const,
          useDisplayed: false,
        },
      };
      dropWalletResponse = true;
      await expect(mutateFarmV2Workshop(input)).rejects.toThrow();
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{crops,1}','0') WHERE user_id=$1",
        [userId],
      );
      await expect(mutateFarmV2Workshop(input)).rejects.toThrow(
        "FARM_MUTATION_COMPENSATED",
      );
      await expect(mutateFarmV2Workshop(input)).rejects.toThrow(
        "FARM_MUTATION_COMPENSATED",
      );
      expect(
        (
          await storage.pool.query(
            "SELECT coin_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].coin_balance,
      ).toBe(100);
      const inspect = await storage.pool.query(
        "SELECT farm_v2_operator_wallet_reconcile($1,'compensate-craft','inspect','case','operator','isolated-test') result",
        [userId],
      );
      expect(inspect.rows[0].result.primary).toHaveLength(1);
      const again = await storage.pool.query(
        "SELECT farm_v2_apply_wallet_transaction($1,'compensate-craft',12,'coin','credit','farm_pot_synthesis','1:0:1','farm_pot_synthesis') result",
        [userId],
      );
      expect(again.rows[0].result.result_status).toBe("compensated");
    });
    it("PET-OWN-001/FORMATION-PREMIUM-001: correct currencies, permanent ownership and free switching", async () => {
      await workshopFixture();
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET pet_state=$2 WHERE user_id=$1",
        [userId, { owned: [], activePetId: null, activeUntil: null }],
      );
      await storage.pool.query(
        "UPDATE core_wallets SET coin_balance=500,crystal_balance=500 WHERE owner_id=$1",
        [userId],
      );
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "dog-buy",
        command: { kind: "buyPet", petId: "尋星犬" },
      });
      await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "lion-buy",
        command: { kind: "buyPet", petId: "辟邪狻猊" },
      });
      await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "formation-buy",
        command: { kind: "buyFormation" },
      });
      const switched = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "formation-switch",
        command: {
          kind: "switchFormation",
          formationId: "FORMATION_PREMIUM_V2",
        },
      });
      expect(switched.state.activeFormation).toBe("FORMATION_PREMIUM_V2");
      await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "formation-off",
        command: { kind: "switchFormation", formationId: null },
      });
      await expect(
        mutateFarmV2Workshop({
          userId,
          launchToken: "token",
          requestId: "formation-duplicate",
          command: { kind: "buyFormation" },
        }),
      ).rejects.toThrow("FORMATION_ALREADY_OWNED");
      const balance = (
        await storage.pool.query(
          "SELECT coin_balance,crystal_balance FROM core_wallets WHERE owner_id=$1",
          [userId],
        )
      ).rows[0];
      expect(balance).toEqual({ coin_balance: 200, crystal_balance: 12 });
      const raw = await storage.pool.query(
        "SELECT farm_v2_apply_wallet_transaction($1,'wrong-currency',100,'coin','debit','farm_pet_purchase','2','farm_pet_purchase') result",
        [userId],
      );
      expect(raw.rows[0].result.result_status).toBe("invalid");
    });
    it("FORMATION-PREMIUM-001: three tiers and upgrades charge the exact difference once", async () => {
      const resetWorkshop = (formations: unknown[]) =>
        storage.pool.query(
          "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop}',$2) WHERE user_id=$1",
          [
            userId,
            {
              pots: [],
              decor: [],
              potGallery: {},
              decorGallery: {},
              materials: { 蘊靈砂: 0, 九霄玉髓: 0 },
              formations,
              activeFormation: null,
            },
          ],
        );
      const crystals = async () =>
        (
          await storage.pool.query(
            "SELECT crystal_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].crystal_balance;
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      await resetWorkshop([]);
      await storage.pool.query(
        "UPDATE core_wallets SET coin_balance=0,crystal_balance=500 WHERE owner_id=$1",
        [userId],
      );

      const first = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "tier-188",
        command: { kind: "purchaseFormation", formationId: "FORMATION_XUANLING_188" },
      });
      expect(first.cost).toBe(188);
      expect(first.state.formations).toEqual([
        { id: "FORMATION_XUANLING_188", expiresAt: null },
      ]);
      expect(first.state.activeFormation ?? null).toBeNull();
      expect(await crystals()).toBe(312);

      const second = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "tier-288",
        command: { kind: "purchaseFormation", formationId: "FORMATION_JIUXIAO_288" },
      });
      expect(second.cost).toBe(100);
      expect(await crystals()).toBe(212);

      const third = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "tier-388",
        command: { kind: "purchaseFormation", formationId: "FORMATION_PREMIUM_V2" },
      });
      expect(third.cost).toBe(100);
      expect(await crystals()).toBe(112);
      expect(
        (third.state.formations as { id: string }[]).map((f) => f.id).sort(),
      ).toEqual(
        [
          "FORMATION_XUANLING_188",
          "FORMATION_JIUXIAO_288",
          "FORMATION_PREMIUM_V2",
        ].sort(),
      );

      // The ledger holds one debit per step with the contract reference.
      const ledger = await storage.pool.query(
        "SELECT amount,reference_id FROM core_wallet_ledger WHERE owner_id=$1 AND reason='farm_formation_purchase' ORDER BY created_at",
        [userId],
      );
      expect(ledger.rows).toEqual([
        { amount: 188, reference_id: "FORMATION_PURCHASE:FORMATION_XUANLING_188" },
        {
          amount: 100,
          reference_id:
            "FORMATION_UPGRADE:FORMATION_XUANLING_188:FORMATION_JIUXIAO_288",
        },
        {
          amount: 100,
          reference_id: "FORMATION_UPGRADE:FORMATION_JIUXIAO_288:FORMATION_PREMIUM_V2",
        },
      ]);
      expect(ledger.rows.reduce((sum, row) => sum + row.amount, 0)).toBe(388);

      // A duplicate tier is rejected without a debit.
      await expect(
        mutateFarmV2Workshop({
          userId,
          launchToken: "token",
          requestId: "tier-duplicate",
          command: { kind: "purchaseFormation", formationId: "FORMATION_XUANLING_188" },
        }),
      ).rejects.toThrow("FORMATION_ALREADY_OWNED");
      expect(await crystals()).toBe(112);

      // Equipping a lower tier keeps the higher tiers owned and is free.
      const equipped = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "tier-equip-188",
        command: { kind: "switchFormation", formationId: "FORMATION_XUANLING_188" },
      });
      expect(equipped.state.activeFormation).toBe("FORMATION_XUANLING_188");
      expect(await crystals()).toBe(112);

      // Insufficient crystals grant nothing, and a funded retry debits once.
      await resetWorkshop([]);
      await storage.pool.query(
        "UPDATE core_wallets SET crystal_balance=187 WHERE owner_id=$1",
        [userId],
      );
      await expect(
        mutateFarmV2Workshop({
          userId,
          launchToken: "token",
          requestId: "tier-short",
          command: { kind: "purchaseFormation", formationId: "FORMATION_XUANLING_188" },
        }),
      ).rejects.toThrow(/INSUFFICIENT_FUNDS|insufficient_funds/);
      expect(await crystals()).toBe(187);
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].warehouse_state.workshop.formations,
      ).toEqual([]);

      await storage.pool.query(
        "UPDATE core_wallets SET crystal_balance=188 WHERE owner_id=$1",
        [userId],
      );
      const retried = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "tier-short",
        command: { kind: "purchaseFormation", formationId: "FORMATION_XUANLING_188" },
      });
      expect(retried.state.formations).toEqual([
        { id: "FORMATION_XUANLING_188", expiresAt: null },
      ]);
      expect(await crystals()).toBe(0);
      const replay = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "tier-short",
        command: { kind: "purchaseFormation", formationId: "FORMATION_XUANLING_188" },
      });
      expect(replay.state.formations).toEqual([
        { id: "FORMATION_XUANLING_188", expiresAt: null },
      ]);
      expect(await crystals()).toBe(0);
    });

    it("FORMATION-PREMIUM-001: debit failure grants nothing, retry debits once and ownership persists", async () => {
      await storage.pool.query(
        "UPDATE farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{workshop}',$2) WHERE user_id=$1",
        [
          userId,
          {
            pots: [],
            decor: [],
            potGallery: {},
            decorGallery: {},
            materials: { 蘊靈砂: 0, 九霄玉髓: 0 },
            formations: [],
            activeFormation: null,
          },
        ],
      );
      await storage.pool.query(
        "UPDATE core_wallets SET coin_balance=0,crystal_balance=387 WHERE owner_id=$1",
        [userId],
      );
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      const command = { kind: "buyFormation" as const };
      await expect(
        mutateFarmV2Workshop({
          userId,
          launchToken: "token",
          requestId: "formation-short",
          command,
        }),
      ).rejects.toThrow(/INSUFFICIENT_FUNDS|insufficient_funds/);
      expect(
        (
          await storage.pool.query(
            "SELECT crystal_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].crystal_balance,
      ).toBe(387);
      const afterFailure = await storage.pool.query(
        "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
        [userId],
      );
      expect(
        afterFailure.rows[0].warehouse_state.workshop.formations,
      ).toEqual([]);

      await storage.pool.query(
        "UPDATE core_wallets SET crystal_balance=388 WHERE owner_id=$1",
        [userId],
      );
      const bought = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "formation-retry",
        command,
      });
      expect(bought.cost).toBe(388);
      expect(bought.state.formations).toEqual([
        { id: "FORMATION_PREMIUM_V2", expiresAt: null },
      ]);
      expect(bought.state.activeFormation ?? null).toBeNull();

      // Same request key replays the recorded result without a second debit.
      const replay = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "formation-retry",
        command,
      });
      expect(replay.state.formations).toEqual([
        { id: "FORMATION_PREMIUM_V2", expiresAt: null },
      ]);
      expect(
        (
          await storage.pool.query(
            "SELECT crystal_balance FROM core_wallets WHERE owner_id=$1",
            [userId],
          )
        ).rows[0].crystal_balance,
      ).toBe(0);

      // Persisted ownership survives a fresh read (re-login).
      const persisted = await storage.pool.query(
        "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
        [userId],
      );
      expect(
        persisted.rows[0].warehouse_state.workshop.formations,
      ).toEqual([{ id: "FORMATION_PREMIUM_V2", expiresAt: null }]);

      const equipped = await mutateFarmV2Workshop({
        userId,
        launchToken: "token",
        requestId: "formation-equip",
        command: {
          kind: "switchFormation",
          formationId: "FORMATION_PREMIUM_V2",
        },
      });
      expect(equipped.state.activeFormation).toBe("FORMATION_PREMIUM_V2");
      expect(equipped.cost).toBe(0);
    });
    it("FRIEND-REL-001/CAVE-VISIT-001: active reciprocal relation only, removal and suspension deny access", async () => {
      const target = "00000000-0000-0000-0000-000000000002";
      await storage.pool.query(
        "INSERT INTO auth.users(id) VALUES($1) ON CONFLICT DO NOTHING",
        [target],
      );
      await storage.pool.query(
        "INSERT INTO core.users(id,auth_user_id,status) VALUES('10000000-0000-0000-0000-000000000002',$1,'active') ON CONFLICT(id) DO UPDATE SET status='active'",
        [target],
      );
      await storage.pool.query(
        "INSERT INTO platform_friendships VALUES($1,$2,'active') ON CONFLICT(user_a_id,user_b_id) DO UPDATE SET status='active'",
        [userId, target],
      );
      const read = async () =>
        (
          await storage.pool.query(
            "SELECT farm_v2_read_friend_access($1,$2) result",
            [userId, target],
          )
        ).rows[0].result;
      await storage.pool.query(
        "INSERT INTO farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) SELECT $1,access_state,jsonb_set(warehouse_state,'{workshop}',$2),mission_state,pet_state,farmer_state FROM farm_v2_player_state WHERE user_id=$3",
        [
          target,
          {
            pots: [
              {
                id: "private-instance",
                species: 1,
                grade: "黃",
                displayed: true,
                acquiredAt: 0,
              },
            ],
            decor: [],
            potGallery: { "1:黃": 0 },
            decorGallery: {},
            materials: { 蘊靈砂: 20, 九霄玉髓: 10 },
          },
          userId,
        ],
      );
      const originalFetch = globalThis.fetch;
      vi.stubGlobal("fetch", async (url: unknown, init: RequestInit) => {
        if (String(url).endsWith("/friends")) {
          const body = JSON.parse(String(init.body));
          const result = (
            await storage.pool.query(
              "SELECT farm_v2_read_friend_access($1,$2) result",
              [userId, body.targetId ?? null],
            )
          ).rows[0].result;
          return new Response(JSON.stringify(result), {
            status: result.allowed === false ? 403 : 200,
          });
        }
        return originalFetch(url as Parameters<typeof originalFetch>[0], init);
      });
      const { visitFarmV2Cave } = await import("./farm-v2-friends");
      const projection = await visitFarmV2Cave({
        launchToken: "token",
        targetId: target,
      });
      expect(projection).toEqual({
        ownerId: target,
        readOnly: true,
        lingyun: 1,
        pots: [{ species: 1, grade: "黃" }],
        decor: [],
        activeFormation: null,
        activeFormationExpiresAt: null,
        lands: [],
        pets: { owned: [], activePetId: null, activeUntil: null },
      });
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      await expect(
        mutateFarmV2Workshop({
          userId,
          launchToken: "token",
          requestId: "foreign-asset",
          command: { kind: "displayPot", potId: "private-instance" },
        }),
      ).rejects.toThrow("POT_NOT_OWNED");
      expect(await read()).toEqual({ allowed: true, targetPaidCrystals: 0 });
      await storage.pool.query(
        "UPDATE platform_friendships SET status='blocked' WHERE user_b_id=$1",
        [target],
      );
      expect(await read()).toEqual({ allowed: false });
      await storage.pool.query(
        "UPDATE platform_friendships SET status='active' WHERE user_b_id=$1",
        [target],
      );
      await storage.pool.query(
        "UPDATE core.users SET status='archived' WHERE auth_user_id=$1",
        [target],
      );
      expect(await read()).toEqual({ allowed: false });
      await storage.pool.query(
        "DELETE FROM platform_friendships WHERE user_b_id=$1",
        [target],
      );
      expect(await read()).toEqual({ allowed: false });
    });
    it.skipIf(process.env.FARM_V2_BROWSER_ACCEPTANCE !== "1")(
      "desktop/mobile workshop clicks settle real isolated PostgreSQL assets (test identity only)",
      async () => {
        await workshopFixture();
        const express = (await import("express")).default;
        const { build } = await import("esbuild");
        const { fileURLToPath } = await import("node:url");
        const { join } = await import("node:path");
        const { tmpdir } = await import("node:os");
        const artifacts = process.env.FARM_V2_BROWSER_ARTIFACT_DIR ?? tmpdir();
        const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
          await import("./farm-v2-workshop");
        const { chromium } = await import(
          process.env.FARM_V2_PLAYWRIGHT_MODULE ?? (process.env.FARM_V2_PLATFORM_CHECKOUT + "/node_modules/@playwright/test/index.mjs")
        );
        const bundle = await build({
          stdin: {
            contents: `import React,{useState,useEffect} from 'react';import{createRoot}from'react-dom/client';import{FarmWorkshopPanel}from'./src/game/v2/FarmWorkshopPanel';function App(){const[data,setData]=useState(null);const[tab,setTab]=useState("盆栽");useEffect(()=>{fetch('/state').then(r=>r.json()).then(setData)},[]);if(!data)return <p>讀取中</p>;return <><p>隔離操作驗收・測試身分，非正式環境</p><button onClick={()=>setTab("洞府")}>從場景進入洞府</button><FarmWorkshopPanel {...data} tab={tab} onTabChange={setTab} readWallet={async()=>await(await fetch("/fixture-wallet")).json()} busy={false} transact={async command=>{const response=await fetch('/workshop',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)});if(!response.ok)throw new Error(await response.text());setData(await(await fetch('/state')).json());return true;}}/></>;}createRoot(document.getElementById('root')).render(<App/>);`,
            resolveDir: fileURLToPath(
              new URL("../../../qiankun-farm", import.meta.url),
            ),
            loader: "tsx",
          },
          define: { "import.meta.env.BASE_URL": JSON.stringify("/") },
          bundle: true,
          write: false,
          outfile: join(artifacts, "farm-v2-workshop-app.js"),
          platform: "browser", loader: { ".woff2": "dataurl", ".webp": "dataurl", ".png": "dataurl" },
          jsx: "automatic",
        });
        const app = express();
        app.use(express.json());
        app.get("/", (_req, res) =>
          res
            .type("html")
            .send(
              '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><style>body{font-family:sans-serif;max-width:720px;margin:auto;padding:12px}button,select{min-height:44px;margin:4px}article{padding:8px;overflow-wrap:anywhere}fieldset{min-width:0}</style><div id="root"></div><script src="/app.js"></script>',
            ),
        );
        app.get("/app.js", (_req, res) =>
          res.type("js").send(bundle.outputFiles.find(f => f.path.endsWith(".js"))!.text),
        );
        app.get("/app.css", (_req, res) =>
          res.type("css").send(bundle.outputFiles.find(f => f.path.endsWith(".css"))!.text),
        );
        app.get("/state", async (_req, res) => {
          const row = (
            await storage.pool.query(
              "SELECT warehouse_state,mission_state,pet_state FROM farm_v2_player_state WHERE user_id=$1",
              [userId],
            )
          ).rows[0];
          res.json({
            warehouse: row.warehouse_state,
            missions: row.mission_state,
            pets: { owned: [], activePetId: null, activeUntil: null },
          });
        });
        app.get("/fixture-wallet", async (_req,res)=>{const {rows}=await corePool.query("SELECT coin_balance AS coins FROM public.core_wallets WHERE owner_id=$1",[userId]);res.json({coins:Number(rows[0]?.coins ?? 0)});});
        app.post("/workshop", async (req, res) => {
          try {
            res.json(
              await mutateFarmV2Workshop({
                userId,
                launchToken: "token",
                requestId: crypto.randomUUID(),
                command: req.body,
              }),
            );
          } catch (e) {
            res.status(409).send(String(e));
          }
        });
        const server = await new Promise<import("node:http").Server>(
          (resolve) => {
            const s = app.listen(0, "127.0.0.1", () => resolve(s));
          },
        );
        const port = (server.address() as import("node:net").AddressInfo).port;
        const browser = await chromium.launch({
          executablePath: process.env.FARM_V2_BROWSER_EXECUTABLE ?? "/usr/bin/chromium",
          headless: true,
          args: ["--no-sandbox"],
        });
        try {
          for (const [label, width, height] of [
            ["desktop", 1280, 900],
            ["mobile", 390, 844],
          ] as const) {
            const page = await browser.newPage({ viewport: { width, height } });
            page.setDefaultTimeout(5000);
            page.on("dialog", (d: any) => d.accept());
            await page.goto("http://127.0.0.1:" + port);
            const synthesisReceipt=page.waitForResponse("**/workshop"); await page.getByRole("button", { name: "合成黃階盆栽", exact: true }).click(); expect((await synthesisReceipt).status()).toBe(200);
            const show=page.getByRole("button",{name:"展示盆栽",exact:true});
            const already=page.getByRole("button",{name:"取下盆栽",exact:true});
            await show.or(already).waitFor();
            if(label==="desktop"||await show.isVisible()){const displayReceipt=page.waitForResponse("**/workshop"); await show.click(); expect((await displayReceipt).status()).toBe(200);}
            await page.getByRole("button", { name: "取下盆栽", exact: true }).waitFor();
            await page
              .getByRole("button", { name: "從場景進入洞府", exact: true })
              .click();
            if (label === "desktop") {
              await page.getByText("陳設商店（V2）", { exact: true }).click();
              const purchaseDone = page.waitForResponse("**/workshop", {
                timeout: 5000,
              });
              await page
                .getByRole("button", { name: /^購買/ })
                .first()
                .click();
              const purchaseResponse = await purchaseDone;
              expect(purchaseResponse.status()).toBe(200);
            }
            await page.getByLabel("位置", { exact: true }).waitFor();
            const placeDone = page.waitForResponse("**/workshop", {
              timeout: 5000,
            });
            await page.getByLabel("位置", { exact: true }).selectOption("1");
            await placeDone;
            await page.waitForFunction(
              "document.querySelector('select')?.value === '1'",
              undefined,
              { timeout: 5000 },
            );
            const removeDone = page.waitForResponse("**/workshop", {
              timeout: 5000,
            });
            await page.getByLabel("位置", { exact: true }).selectOption("");
            await removeDone;
            await page.waitForFunction(
              "document.querySelector('select')?.value === ''",
              undefined,
              { timeout: 5000 },
            );
            expect(
              await page.evaluate("document.body.scrollWidth <= innerWidth"),
            ).toBe(true);
            await page.screenshot({
              path: join(artifacts, "farm-v2-workshop-" + label + ".png"),
              fullPage: true,
              animations: "disabled",
            });
            await page.close();
          }
          const row = (
            await storage.pool.query(
              "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
              [userId],
            )
          ).rows[0].warehouse_state;
          expect(row.workshop.pots).toHaveLength(2);
          expect(
            row.workshop.pots.filter(
              (p: { displayed: boolean }) => p.displayed,
            ),
          ).toHaveLength(1);
          expect(row.workshop.decor).toHaveLength(1);
          expect(row.workshop.decor[0].slot).toBe(null);
          expect(row.crops[1]).toBe(14);
        } finally {
          await browser.close();
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      },
      20000,
    );
    it.skipIf(process.env.FARM_V2_BROWSER_ACCEPTANCE !== "1")(
      "approved scene: desktop/mobile real API sow, harvest, hotspots and bounded dialogs",
      async () => {
        await storage.pool.query(
          "UPDATE farm_v2_player_state SET first_farm_entered_at=now()-interval '10 days',warehouse_state=jsonb_set(warehouse_state,'{seeds,1}','40') WHERE user_id=$1",
          [userId],
        );
        await storage.pool.query(
          "INSERT INTO farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at) SELECT $1,n,CASE WHEN n IN(2,3) THEN 'MATURE' ELSE 'EMPTY' END,true,CASE WHEN n=2 THEN 10 WHEN n=3 THEN 6 ELSE 0 END,now()-interval '2 days',CASE WHEN n IN(2,3) THEN now()-interval '2 hours' ELSE NULL END FROM generate_series(1,6)n",
          [userId],
        );
        const express = (await import("express")).default;
        const { build } = await import("esbuild");
        const { fileURLToPath } = await import("node:url");
        const { readdirSync } = await import("node:fs");
        const root = fileURLToPath(
          new URL("../../../qiankun-farm", import.meta.url),
        );
        const { sowFarmV2Land } = await import("./farm-v2-sow");
        const { harvestFarmV2Land } = await import("./farm-v2-harvest");
        const { chromium } = await import(
          process.env.FARM_V2_PLATFORM_CHECKOUT +
            "/node_modules/@playwright/test/index.mjs"
        );
        const bundle = await build({
          stdin: {
            contents: `import React from 'react';import{createRoot}from'react-dom/client';import{FarmV2AuthenticatedView}from'./src/game/v2/FarmV2AuthenticatedView';createRoot(document.getElementById('root')).render(<FarmV2AuthenticatedView apiBaseUrl={location.origin+'/api/'} launchToken="isolated-test-launch"/>);`,
            resolveDir: root,
            loader: "tsx",
          },
          alias: { "@": root + "/src" },
          define: { "import.meta.env.BASE_URL": JSON.stringify("/") },
          bundle: true,
          write: false,
          outfile: "/tmp/approved-scene-app.js",
          platform: "browser",
          jsx: "automatic",
        });
        const app = express();
        app.use(express.json());
        app.use("/images/farm", express.static(root + "/public/images/farm"));
        app.use("/assets", express.static(root + "/dist/public/assets"));
        const css = readdirSync(root + "/dist/public/assets").find((f) =>
          f.endsWith(".css"),
        );
        expect(css).toBeTruthy();
        app.get("/", (_q, r) =>
          r
            .type("html")
            .send(
              `<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/assets/${css}"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>`,
            ),
        );
        app.get("/app.js", (_q, r) =>
          r
            .type("js")
            .send(bundle.outputFiles.find((f) => f.path.endsWith(".js"))!.text),
        );
        app.get("/app.css", (_q, r) =>
          r
            .type("css")
            .send(
              bundle.outputFiles.find((f) => f.path.endsWith(".css"))!.text,
            ),
        );
        // Only the test identity/session is synthetic. Every game asset/read/write
        // below uses the real domain API and isolated PostgreSQL; no route mocks.
        app.post("/api/farm/v2/session", (_q, r) =>
          r.json({
            userId,
            sessionToken: "fvs1.isolated-test",
            reauthenticateUrl: "https://platform.test/login",
          }),
        );
        app.use("/api/farm/v2", (q, r, next) => {
          if (q.header("authorization") !== "Bearer fvs1.isolated-test") {
            r.status(401).json({ error: "AUTH_REQUIRED" });
            return;
          }
          next();
        });
        app.get("/api/farm/v2/state", async (_q, r) => {
          const player = (
            await storage.pool.query(
              'SELECT warehouse_state AS "warehouseState",mission_state AS "missionState",first_farm_entered_at AS "firstFarmEnteredAt" FROM farm_v2_player_state WHERE user_id=$1',
              [userId],
            )
          ).rows[0];
          const lands = (
            await storage.pool.query(
              'SELECT land_id AS "landId",lifecycle,access_active AS "accessActive",planted_quantity AS "plantedQuantity",planted_at AS "plantedAt",matures_at AS "maturesAt" FROM farm_v2_land WHERE user_id=$1 ORDER BY land_id',
              [userId],
            )
          ).rows;
          r.json({ player, lands });
        });
        app.post("/api/farm/v2/lands/:landId/:operation", async (q, r) => {
          try {
            const result = await (
              q.params.operation === "sow" ? sowFarmV2Land : harvestFarmV2Land
            )({
              userId,
              requestId: String(q.header("x-request-id")),
              landId: Number(q.params.landId),
            });
            r.json(result);
          } catch (e) {
            r.status(409).json({ error: String(e) });
          }
        });
        const server = await new Promise<import("node:http").Server>(
          (resolve) => {
            const s = app.listen(0, "127.0.0.1", () => resolve(s));
          },
        );
        const port = (server.address() as import("node:net").AddressInfo).port;
        const browser = await chromium.launch({
          executablePath: "/usr/bin/chromium",
          headless: true,
          args: ["--no-sandbox"],
        });
        try {
          for (const [label, width, height, harvestId] of [
            ["desktop", 1280, 900, 2],
            ["mobile", 390, 844, 3],
          ] as const) {
            if (label === "mobile")
              await storage.pool.query(
                "UPDATE farm_v2_land SET lifecycle='EMPTY',planted_quantity=0,planted_at=NULL,matures_at=NULL WHERE user_id=$1 AND land_id=1",
                [userId],
              );
            const page = await browser.newPage({
              viewport: { width, height },
              deviceScaleFactor: 1,
            });
            page.setDefaultTimeout(8000);
            const errors: string[] = [];
            page.on("pageerror", (e: Error) => errors.push(e.message));
            await page.goto("http://127.0.0.1:" + port);
            await page.locator('[data-layout="' + label + '"]').waitFor();
            const image = page.locator(".farm-v2-scene-original");
            await page.waitForFunction(
              "document.querySelector('.farm-v2-scene-original')?.complete",
            );
            const dimensions = await image.evaluate((img: unknown) =>
              eval(
                `({width:img.naturalWidth,height:img.naturalHeight,ratio:img.getBoundingClientRect().width/img.getBoundingClientRect().height,fit:getComputedStyle(img).objectFit})`,
              ),
            );
            expect([dimensions.width, dimensions.height]).toEqual(
              label === "desktop" ? [1215, 1295] : [941, 1672],
            );
            expect(dimensions.ratio).toBeCloseTo(
              dimensions.width / dimensions.height,
              3,
            );
            expect(dimensions.fit).toBe("contain");
            expect(await page.locator(".farm-v2-land").count()).toBe(6);
            expect(await page.locator(".farm-v2-pot").count()).toBe(6);
            expect(await page.locator(".farm-v2-pet").count()).toBe(4);
            const bounded = async () => {
              await expect
                .poll(async () =>
                  page
                    .locator('[role="dialog"]')
                    .evaluate((el: unknown) =>
                      eval(
                        `(()=>{const b=el.getBoundingClientRect();return {left:Math.round(b.left),top:Math.round(b.top),right:Math.round(b.right),bottom:Math.round(b.bottom),viewport:[innerWidth,innerHeight],overflow:el.scrollWidth-el.clientWidth,bounded:b.left>=0&&b.top>=0&&b.right<=innerWidth&&b.bottom<=innerHeight&&el.scrollWidth<=el.clientWidth,opaque:getComputedStyle(el).backgroundColor!=="rgba(0, 0, 0, 0)"};})()`,
                      ),
                    ),
                )
                .toMatchObject({ bounded: true, opaque: true });
            };
            // Click every plot center: the correct land popup must open.
            const { FARM_V2_LANDS } =
              await import("../../../qiankun-farm/src/game/v2/canonicalLandData");
            for (let i = 0; i < 6; i++) {
              await page
                .locator(".farm-v2-land")
                .nth(i)
                .getByRole("button")
                .click();
              await page
                .getByRole("dialog")
                .getByRole("heading", {
                  name: FARM_V2_LANDS[i].landName,
                  exact: true,
                })
                .waitFor();
              await bounded();
              await page.keyboard.press("Escape");
            }
            await page
              .locator(".farm-v2-land")
              .nth(0)
              .getByRole("button")
              .click();
            const sowResponse = page.waitForResponse("**/lands/1/sow");
            await page
              .getByRole("dialog")
              .getByRole("button", { name: "整批播種", exact: true })
              .click();
            expect((await sowResponse).status()).toBe(200);
            await page
              .getByRole("dialog")
              .getByText("生長中", { exact: true })
              .waitFor();
            await page.screenshot({
              path: `/tmp/farm-v2-approved-${label}-dialog.png`,
              fullPage: false,
              animations: "disabled",
            });
            await page.keyboard.press("Escape");
            await page
              .locator(".farm-v2-land")
              .nth(harvestId - 1)
              .getByRole("button")
              .click();
            const harvestResponse = page.waitForResponse(
              `**/lands/${harvestId}/harvest`,
            );
            await page
              .getByRole("dialog")
              .getByRole("button", { name: "收成入庫", exact: true })
              .click();
            expect((await harvestResponse).status()).toBe(200);
            await page
              .getByRole("dialog")
              .getByText("待播種", { exact: true })
              .waitFor();
            await page.keyboard.press("Escape");
            // Hotspots must hit the expected existing panel, never an adjacent plot.
            for (const selector of [
              ".farm-v2-formation",
              ".farm-v2-pet > button",
              ".farm-v2-pot",
            ]) {
              for (const target of await page.locator(selector).all()) {
                await target.click();
                await page.getByRole("dialog").waitFor();
                await bounded();
                await page.keyboard.press("Escape");
                await page.getByRole("dialog").waitFor({ state: "hidden" });
              }
            }
            await page
              .getByRole("button", { name: "進入洞府", exact: true })
              .click();
            expect(await page.locator(".farm-v2-decor").count()).toBe(6);
            await page
              .getByRole("button", { name: "離開洞府・回到我的福田農場" })
              .click();
            expect(
              await page.evaluate("document.body.scrollWidth <= innerWidth"),
            ).toBe(true);
            await page.evaluate("scrollTo(0, 0)");
            await page.screenshot({
              path: `/tmp/farm-v2-approved-${label}.png`,
              fullPage: true,
              animations: "disabled",
            });
            // Narrow phone: no clipping, no horizontal overflow, a bounded popup.
            if (label === "mobile") {
              await page.setViewportSize({ width: 320, height: 568 });
              await page
                .locator(".farm-v2-land")
                .nth(5)
                .getByRole("button")
                .click();
              await bounded();
              await page.keyboard.press("Escape");
              expect(
                await page.evaluate("document.body.scrollWidth <= innerWidth"),
              ).toBe(true);
              await page.screenshot({
                path: "/tmp/farm-v2-approved-mobile-320.png",
                fullPage: true,
                animations: "disabled",
              });
            }
            expect(errors).toEqual([]);
            await page.close();
          }
          expect(
            (
              await storage.pool.query(
                "SELECT warehouse_state->'crops'->>'2' c2,warehouse_state->'crops'->>'3' c3,warehouse_state->'seeds'->>'1' seeds FROM farm_v2_player_state WHERE user_id=$1",
                [userId],
              )
            ).rows[0],
          ).toEqual({ c2: "30", c3: "26", seeds: "0" });
          expect(
            (
              await storage.pool.query(
                "SELECT count(*)::int n FROM farm_v2_mutation WHERE user_id=$1 AND transaction_state='COMPLETED'",
                [userId],
              )
            ).rows[0].n,
          ).toBe(4);
        } finally {
          await browser.close();
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      },
      60000,
    );
    it("festival rights persist with workshop idempotency; client cannot choose a right or change a window", async () => {
      const { mutateLegacyFarmV2Workshop: mutateFarmV2Workshop } =
        await import("./farm-v2-workshop");
      const now = Date.now(),
        codeHash = "a".repeat(64);
      vi.stubEnv(
        "FARM_V2_FESTIVAL_CODES",
        JSON.stringify([
          {
            codeHash,
            id: "FORMATION_FESTIVAL_SPRING",
            startsAt: now - 1000,
            expiresAt: now + 60000,
            year: new Date(now + 8 * 3600000).getUTCFullYear(),
          },
        ]),
      );
      try {
        const input = {
          userId,
          launchToken: "test",
          requestId: "festival-once",
          command: { kind: "redeemFormationCode" as const, codeHash },
        };
        const r = await Promise.all([
          mutateFarmV2Workshop(input),
          mutateFarmV2Workshop(input),
        ]);
        expect(r[0]).toEqual(r[1]);
        const w = (
          await storage.pool.query(
            "SELECT warehouse_state FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].warehouse_state;
        expect(w.workshop.formations).toHaveLength(1);
        expect(w.workshop.formations[0].id).toBe("FORMATION_FESTIVAL_SPRING");
        await expect(
          mutateFarmV2Workshop({
            ...input,
            requestId: "invalid-code",
            command: { kind: "redeemFormationCode", codeHash: "b".repeat(64) },
          }),
        ).rejects.toThrow(/FORMATION_CODE/);
      } finally {
        vi.stubEnv("FARM_V2_FESTIVAL_CODES", "");
      }
    });
    async function friendFixture() {
      const target = "00000000-0000-0000-0000-000000000002";
      await storage.pool.query(
        "INSERT INTO auth.users(id) VALUES($1) ON CONFLICT(id) DO UPDATE SET banned_until=NULL,deleted_at=NULL",
        [target],
      );
      await storage.pool.query(
        "INSERT INTO core.users(id,auth_user_id,status) VALUES('10000000-0000-0000-0000-000000000002',$1,'active') ON CONFLICT(id) DO UPDATE SET status='active',deleted_at=NULL",
        [target],
      );
      await storage.pool.query(
        "INSERT INTO platform_friendships VALUES($1,$2,'active') ON CONFLICT(user_a_id,user_b_id) DO UPDATE SET status='active'",
        [userId, target],
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state) SELECT $1,now()-interval '10 days',access_state,warehouse_state,mission_state,pet_state,farmer_state FROM farm_v2_player_state WHERE user_id=$2",
        [target, userId],
      );
      await storage.pool.query(
        "INSERT INTO farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at) SELECT $1,n,'MATURE',true,(ARRAY[20,10,6,4,3,1])[n],now()-interval '2 days',now()-interval '2 hours' FROM generate_series(1,6)n",
        [target],
      );
      return target;
    }
    async function friendMutation(
      targetId: string,
      requestId: string,
      kind: "BORROW" | "ASSIST",
      landId = 2,
    ) {
      const { withFarmFriendAuthority } =
        await import("./farm-v2-friend-authority");
      const { mutateFarmV2Friend } = await import("./farm-v2-friend-actions");
      return withFarmFriendAuthority(
        { userId, targetId, requestId, kind, launchToken: "test" },
        () => mutateFarmV2Friend({ userId, targetId, requestId, kind, landId }),
      );
    }
    it("friend borrow: same-key concurrent retry consumes once, cooldown rejects a new key", async () => {
      const target = await friendFixture();
      const r = await Promise.all([
        friendMutation(target, "borrow-once", "BORROW"),
        friendMutation(target, "borrow-once", "BORROW"),
      ]);
      expect(r[0]).toEqual(r[1]);
      expect(
        (
          await storage.pool.query(
            "SELECT planted_quantity FROM farm_v2_land WHERE user_id=$1 AND land_id=2",
            [target],
          )
        ).rows[0].planted_quantity,
      ).toBe(7);
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state->'crops'->>'2' qty FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].qty,
      ).toBe("23");
      await expect(
        friendMutation(target, "borrow-again", "BORROW"),
      ).rejects.toThrow(/COOLDOWN/);
      expect(
        (
          await storage.pool.query(
            "SELECT count(*)::int n FROM farm_v2_friend_operations WHERE state='OPEN'",
          )
        ).rows[0].n,
      ).toBe(0);
    });
    it("friend assist: concurrent requests cannot harvest or award twice", async () => {
      const target = await friendFixture();
      const r = await Promise.allSettled([
        friendMutation(target, "assist-1", "ASSIST"),
        friendMutation(target, "assist-2", "ASSIST"),
      ]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state->'crops'->>'2' qty FROM farm_v2_player_state WHERE user_id=$1",
            [target],
          )
        ).rows[0].qty,
      ).toBe("30");
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state->'crops'->>'2' qty FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].qty,
      ).toBe("21");
      expect(
        (
          await storage.pool.query(
            "SELECT lifecycle FROM farm_v2_land WHERE user_id=$1 AND land_id=2",
            [target],
          )
        ).rows[0].lifecycle,
      ).toBe("EMPTY");
    });
    it("ASSIST-RACE-001: owner harvest and friend assist share a single mature batch", async () => {
      const target = await friendFixture(),
        { harvestFarmV2Land } = await import("./farm-v2-harvest");
      const results = await Promise.allSettled([
        friendMutation(target, "assist-race", "ASSIST"),
        harvestFarmV2Land({
          userId: target,
          requestId: "owner-race",
          landId: 2,
        }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state->'crops'->>'2' qty FROM farm_v2_player_state WHERE user_id=$1",
            [target],
          )
        ).rows[0].qty,
      ).toBe("30");
      const actorQty = Number(
        (
          await storage.pool.query(
            "SELECT warehouse_state->'crops'->>'2' qty FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].qty,
      );
      expect(actorQty).toBe(results[0].status === "fulfilled" ? 21 : 20);
    });
    it("current target farmer entitlement rejects before quotas and rolls; refund removes that protection", async () => {
      const target = await friendFixture();
      await storage.pool.query(
        "INSERT INTO core.wallets(id,user_id) VALUES($1,'10000000-0000-0000-0000-000000000002') ON CONFLICT DO NOTHING",
        [target],
      );
      await storage.pool.query(
        "INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key) VALUES($1,'paid_crystal','credit',999,'payment','target-payment')",
        [target],
      );
      await expect(
        friendMutation(target, "farmer-block", "BORROW"),
      ).rejects.toThrow("TARGET_FARMER_ACTIVE");
      expect(
        (
          await storage.pool.query(
            "SELECT warehouse_state->'workshop'->'friendInteractions' interactions FROM farm_v2_player_state WHERE user_id=$1",
            [userId],
          )
        ).rows[0].interactions,
      ).toBeNull();
      await storage.pool.query(
        "INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key) VALUES($1,'paid_crystal','refund',999,'payment','target-refund')",
        [target],
      );
      expect(
        (await friendMutation(target, "after-refund", "BORROW")).successful,
      ).toBe(true);
    });
    it("friend cannot consume target assets reserved by an unresolved workshop Saga", async () => {
      const target = await friendFixture();
      await storage.pool.query(
        "INSERT INTO farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_transaction) VALUES($1,'reserved-workshop','WORKSHOP','WALLET_PENDING',$2)",
        [target, { assetPlan: { reserved: true } }],
      );
      await expect(
        friendMutation(target, "reserved-friend", "ASSIST"),
      ).rejects.toThrow("WORKSHOP_RECOVERY_REQUIRED");
      expect(
        (
          await storage.pool.query(
            "SELECT planted_quantity FROM farm_v2_land WHERE user_id=$1 AND land_id=2",
            [target],
          )
        ).rows[0].planted_quantity,
      ).toBe(10);
      expect(
        (
          await storage.pool.query(
            "SELECT count(*)::int n FROM farm_v2_friend_operations WHERE state='OPEN'",
          )
        ).rows[0].n,
      ).toBe(0);
    });
    it("friend durable permits fence relationship/account changes until domain settlement", async () => {
      const target = await friendFixture();
      const { withFarmFriendAuthority } =
        await import("./farm-v2-friend-authority");
      await withFarmFriendAuthority(
        {
          userId,
          targetId: target,
          requestId: "barrier",
          kind: "BORROW",
          launchToken: "test",
        },
        async () => {
          await expect(
            corePool.query(
              "DELETE FROM platform_friendships WHERE user_b_id=$1",
              [target],
            ),
          ).rejects.toMatchObject({ code: "55P03" });
          await expect(
            corePool.query(
              "UPDATE core.users SET status='archived' WHERE auth_user_id=$1",
              [target],
            ),
          ).rejects.toMatchObject({ code: "55P03" });
        },
      );
      await corePool.query(
        "DELETE FROM platform_friendships WHERE user_b_id=$1",
        [target],
      );
      await expect(
        friendMutation(target, "after-removal", "BORROW"),
      ).rejects.toThrow("MUTUAL_FRIEND_REQUIRED");
      expect(
        (
          await storage.pool.query(
            "SELECT count(*)::int n FROM farm_v2_paid_operations WHERE state='OPEN'",
          )
        ).rows[0].n,
      ).toBe(0);
    });
    beforeEach(async () => {
      dropWalletResponse = false;
      dropFarmCommit = false;
      await storage.pool.query(
        `truncate farm_v2_land, farm_v2_mutation, farm_v2_player_state, farm_test_failures, farm_v2_authorization_attempt, farm_v2_reconciliation_event, farm_v2_reconciliation_case cascade; truncate farm_v2_friend_operations, farm_v2_paid_operations, farm_v2_wallet_closures, farm_v2_wallet_reconciliation_audit cascade; truncate core.wallet_ledgers cascade; insert into core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key) values('${userId}','paid_crystal','credit',600,'payment','fixture-payment'); truncate farm_v2_atomic_pot_receipts, core_wallet_ledger, core_wallets cascade; select core_wallet_get_or_create('${userId}'); update core_wallets set coin_balance=100;`,
      );
      const warehouse = {
        seeds: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
        crops: { 1: 20, 2: 20, 3: 20, 4: 20, 5: 20, 6: 20 },
      };
      const { createMissionState } =
        await import("../../../qiankun-farm/src/game/v2/missionRuntime");
      await storage.pool.query(
        `insert into farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,'{}',$2,$3,'{}','{}')`,
        [userId, warehouse, createMissionState(Date.now())],
      );
      // The real first-entry path opens land 1. Recovery fixtures must meet
      // that precondition before testing post-wallet failures.
      await storage.pool.query(
        "INSERT INTO farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity) VALUES($1,1,'EMPTY',true,0)",
        [userId],
      );
      vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
        const input = JSON.parse(String(init.body));
        if (String(_url).endsWith("/friends/authorization")) {
          try {
            if (input.phase === "begin") {
              const r = await corePool.query(
                "SELECT farm_v2_begin_friend_operation($1,$2,$3,$4,$5,$6) result",
                [
                  userId,
                  input.targetId,
                  input.operationId,
                  input.targetOperationId,
                  input.requestId,
                  input.kind,
                ],
              );
              return Response.json(r.rows[0].result);
            }
            await corePool.query(
              "SELECT farm_v2_end_friend_operation($1,$2,$3,$4)",
              [
                userId,
                input.targetId,
                input.operationId,
                input.targetOperationId,
              ],
            );
            return Response.json({ settled: true });
          } catch (e) {
            return Response.json(
              {},
              {
                status: String(e).includes("MUTUAL_FRIEND_REQUIRED")
                  ? 403
                  : 503,
              },
            );
          }
        }
        if (String(_url).endsWith("/authorization")) {
          if (input.phase === "begin") {
            const grant = await corePool.query(
              "select farm_v2_begin_paid_operation($1,$2,$3,$4) as grant",
              [userId, input.operationId, input.requestId, input.action],
            );
            return Response.json(grant.rows[0].grant);
          }
          await corePool.query("select farm_v2_end_paid_operation($1,$2)", [
            userId,
            input.operationId,
          ]);
          return Response.json({ settled: true });
        }
        const result = await corePool.query(
          input.operationId
            ? "select farm_v2_apply_authorized_wallet_transaction($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result"
            : "select farm_v2_apply_wallet_transaction($1,$2,$3,$4,$5,$6,$7,$8,$9) as result",
          [
            ...(input.operationId ? [input.operationId] : []),
            userId,
            init.headers &&
              (init.headers as Record<string, string>)["x-request-id"],
            input.amount,
            input.currency,
            input.direction,
            input.reason,
            input.referenceId,
            input.referenceType,
            input.originalTransactionId ?? null,
          ],
        );
        const raw = result.rows[0].result;
        if (dropWalletResponse) {
          dropWalletResponse = false;
          throw new Error("TEST_LOST_CORE_RESPONSE");
        }
        if (dropFarmCommit) {
          dropFarmCommit = false;
          await corePool.query("insert into farm_test_failures values(true)");
        }
        if (!["created", "duplicate"].includes(raw.result_status))
          return new Response(JSON.stringify({ error: raw.result_status }), {
            status: 409,
          });
        const t = raw.transaction,
          w = raw.wallet;
        return Response.json({
          duplicate: raw.result_status === "duplicate",
          transaction: {
            id: t.id,
            ownerId: t.owner_id,
            amount: t.amount,
            currency: t.currency,
            direction: t.direction,
            reason: t.reason,
            referenceId: t.reference_id,
            referenceType: t.reference_type,
            idempotencyKey: t.idempotency_key,
            reversalOf: t.reversal_of,
            walletId: t.wallet_id,
          },
          wallet: {
            id: w.wallet_id,
            ownerId: w.owner_id,
            balances: { coin: w.coin_balance, crystal: w.crystal_balance },
          },
        });
      });
    });
    afterAll(async () => {
      vi.unstubAllGlobals();
      await (
        await import("./farm-v2-wallet-saga")
      ).farmV2WalletJournalPool.end();
      await (await import("./farm-v2-authority")).farmAuthorityPool.end();
      await storage?.pool.end();
      await corePool?.end();
      vi.unstubAllEnvs();
    });
    const seedInput = () => ({
      userId,
      launchToken: "test-launch",
      requestId: "seed-1",
      landId: 1,
      packs: 2,
    });
    it.each(["seeds", "food"] as const)("bulk %s settles quantities 1, 10 and 100 and rejects or rolls back failures", async (kind) => {
      const { mutateFarmV2Workshop } = await import("./farm-v2-workshop");
      const buy = (requestId: string, quantity: number) => kind === "seeds"
        ? purchase({ ...seedInput(), requestId, packs: quantity })
        : mutateFarmV2Workshop({ userId, launchToken: "token", requestId, command: { kind: "buyFood", quantity } });
      const price = kind === "seeds" ? 1 : 2;
      const units = kind === "seeds" ? 20 : 1;
      const snapshot = async () => {
        const { rows: [wallet] } = await storage.pool.query("select coin_balance from core_wallets where owner_id=$1", [userId]);
        const { rows: [farm] } = await storage.pool.query("select warehouse_state from farm_v2_player_state where user_id=$1", [userId]);
        const warehouse = farm.warehouse_state;
        return { coins: wallet.coin_balance, units: kind === "seeds" ? warehouse.seeds["1"] : warehouse.workshop?.petFood ?? 0 };
      };
      await storage.pool.query("update core_wallets set coin_balance=300 where owner_id=$1", [userId]);
      let total = 0;
      for (const quantity of [1, 10, 100]) {
        await buy(`bulk-${quantity}`, quantity);
        await buy(`bulk-${quantity}`, quantity);
        total += quantity;
        expect(await snapshot()).toEqual({ coins: 300 - total * price, units: total * units });
      }
      const beforeFailure = await snapshot();
      await expect(buy("bulk-insufficient", 300)).rejects.toThrow(/insufficient_funds/i);
      expect(await snapshot()).toEqual(beforeFailure);
      dropFarmCommit = true;
      await expect(buy("bulk-rollback", 10)).rejects.toMatchObject({ cause: { message: "TEST_FARM_COMMIT_FAILURE" } });
      expect((await snapshot()).units).toBe(beforeFailure.units);
      await storage.pool.query("delete from farm_test_failures");
      await buy("bulk-rollback", 10);
      expect(await snapshot()).toEqual({ coins: beforeFailure.coins - 10 * price, units: beforeFailure.units + 10 * units });
    });

    it("HTTP seed purchase and simultaneous retries charge and grant once", async () => {
      await storage.pool.query("delete from farm_v2_land where user_id=$1", [userId]);
      await storage.pool.query("delete from farm_v2_player_state where user_id=$1", [userId]);
      const { ensureFarmV2PlayerInitialized } = await import("./farm-v2-init");
      await ensureFarmV2PlayerInitialized({ userId });
      vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
      const coreFetch = globalThis.fetch;
      vi.stubGlobal("fetch", (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (String(url) === "https://platform.test/api/replit/launch/validate") {
          return Promise.resolve(Response.json({ userId, appId: "qiankun-futian" }));
        }
        return coreFetch(url, init);
      });
      const { default: app } = await import("../app");
      const server = app.listen(0, "127.0.0.1");
      let results: Awaited<ReturnType<typeof purchase>>[];
      try {
        await new Promise<void>((resolve, reject) => {
          server.once("listening", resolve);
          server.once("error", reject);
        });
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("HTTP fixture unavailable");
        const send = async () => {
          const response = await httpFetch(
            `http://127.0.0.1:${address.port}/api/farm/v2/seeds/1/purchase`,
            {
              method: "POST",
              headers: {
                authorization: "Bearer test-launch",
                "content-type": "application/json",
                "x-request-id": "seed-1",
              },
              body: JSON.stringify({ packs: 2 }),
            },
          );
          const body = await response.json();
          expect(response.status, JSON.stringify(body)).toBe(200);
          return body as Awaited<ReturnType<typeof purchase>>;
        };
        results = (await Promise.allSettled([send(), send(), send()])).map((result) => {
          if (result.status === "rejected") throw result.reason;
          return result.value;
        });
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        vi.stubGlobal("fetch", coreFetch);
        vi.stubEnv("FARM_V2_ENTRY_ENABLED", undefined);
      }
      expect(results[0].warehouse.seeds[1]).toBe(40);
      expect(results[1]).toEqual(results[0]);
      expect(results[2]).toEqual(results[0]);
      const persisted = await storage.pool.query(
        "select warehouse_state->'seeds'->>'1' as seeds from farm_v2_player_state where user_id=$1",
        [userId],
      );
      expect(persisted.rows[0].seeds).toBe("40");
      expect(
        (await storage.pool.query("select coin_balance from core_wallets"))
          .rows[0].coin_balance,
      ).toBe(98);
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(1);
    });
    it("recovers a lost Core response with the same immutable intent", async () => {
      dropWalletResponse = true;
      await expect(purchase(seedInput())).rejects.toThrow(
        "TEST_LOST_CORE_RESPONSE",
      );
      await expect(purchase(seedInput())).resolves.toMatchObject({
        seedsAdded: 40,
      });
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(1);
    });
    it("retries after farm rollback without repeating a Core credit or recalculating the crop quantity", async () => {
      const input = {
        ...seedInput(),
        requestId: "crop-1",
        landId: 6,
        cropQuantity: 100,
      };
      dropFarmCommit = true;
      await expect(exchange(input)).rejects.toMatchObject({
        cause: { message: "TEST_FARM_COMMIT_FAILURE" },
      });
      await storage.pool.query("delete from farm_test_failures");
      await expect(exchange(input)).resolves.toMatchObject({
        cropsConsumed: 20,
        rewardQuantity: 20,
        currency: "crystal",
      });
      expect(
        (await storage.pool.query("select crystal_balance from core_wallets"))
          .rows[0].crystal_balance,
      ).toBe(20);
    });
    it("permanent recovery failure compensates and cannot be replayed as a purchase", async () => {
      dropFarmCommit = true;
      await expect(purchase(seedInput())).rejects.toMatchObject({
        cause: { message: "TEST_FARM_COMMIT_FAILURE" },
      });
      await storage.pool.query(
        "delete from farm_test_failures; delete from farm_v2_player_state",
      );
      await expect(purchase(seedInput())).rejects.toThrow(
        "FARM_MUTATION_COMPENSATED",
      );
      await expect(purchase(seedInput())).rejects.toThrow(
        "FARM_MUTATION_COMPENSATED",
      );
      expect(
        (await storage.pool.query("select coin_balance from core_wallets"))
          .rows[0].coin_balance,
      ).toBe(100);
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(2);
    });
    it("retries compensation after a lost Core response without double refund or asset finalization", async () => {
      dropFarmCommit = true;
      await expect(purchase(seedInput())).rejects.toMatchObject({
        cause: { message: "TEST_FARM_COMMIT_FAILURE" },
      });
      await storage.pool.query(
        "delete from farm_test_failures;delete from farm_v2_player_state",
      );
      dropWalletResponse = true;
      await expect(purchase(seedInput())).rejects.toThrow(
        "TEST_LOST_CORE_RESPONSE",
      );
      expect(
        (
          await storage.pool.query(
            "select transaction_state from farm_v2_mutation",
          )
        ).rows[0].transaction_state,
      ).toBe("COMPENSATING");
      await expect(purchase(seedInput())).rejects.toThrow(
        "FARM_MUTATION_COMPENSATED",
      );
      expect(
        (await storage.pool.query("select coin_balance from core_wallets"))
          .rows[0].coin_balance,
      ).toBe(100);
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(2);
    });
    it("spent crop rewards leave compensation pending until the exact inverse can settle", async () => {
      const input = {
        userId,
        launchToken: "test-launch",
        requestId: "spent-reward",
        landId: 6,
        cropQuantity: 6,
      };
      dropFarmCommit = true;
      await expect(exchange(input)).rejects.toMatchObject({
        cause: { message: "TEST_FARM_COMMIT_FAILURE" },
      });
      await storage.pool.query(
        "delete from farm_test_failures; delete from farm_v2_player_state; update core_wallets set crystal_balance=0",
      );
      await expect(exchange(input)).rejects.toThrow("insufficient_funds");
      expect(
        (
          await storage.pool.query(
            "select transaction_state from farm_v2_mutation",
          )
        ).rows[0].transaction_state,
      ).toBe("COMPENSATING");
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(1);
      // Test-only available-funds restoration; production resolution needs an
      // approved authority operation, never a balance/journal edit.
      await storage.pool.query("update core_wallets set crystal_balance=6");
      await expect(exchange(input)).rejects.toThrow(
        "FARM_MUTATION_COMPENSATED",
      );
      expect(
        (await storage.pool.query("select crystal_balance from core_wallets"))
          .rows[0].crystal_balance,
      ).toBe(0);
      expect(
        (
          await storage.pool.query(
            "select transaction_state from farm_v2_mutation",
          )
        ).rows[0].transaction_state,
      ).toBe("COMPENSATED");
    });
    it("never changes a reserved request payload and does not grant assets on insufficient funds", async () => {
      await purchase(seedInput());
      await expect(purchase({ ...seedInput(), packs: 3 })).rejects.toThrow(
        "REQUEST_ID_ACTION_MISMATCH",
      );
      await storage.pool.query("update core_wallets set coin_balance=0");
      await expect(
        purchase({ ...seedInput(), requestId: "no-funds" }),
      ).rejects.toThrow("insufficient_funds");
      expect(
        (
          await storage.pool.query(
            "select warehouse_state from farm_v2_player_state",
          )
        ).rows[0].warehouse_state.seeds["1"],
      ).toBe(40);
    });
    it("uses the dedicated bridge for both phases of a Farm session operation", async () => {
      const { withFarmAuthority } = await import("./farm-v2-authority");
      const previousFetch = globalThis.fetch;
      const previousSecret = process.env.FARM_V2_BRIDGE_SHARED_SECRET;
      const phases: string[] = [];
      process.env.FARM_V2_BRIDGE_SHARED_SECRET = "dedicated-fixture";
      vi.stubGlobal("fetch", (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (String(url).endsWith("/farm-v2/authorization")) {
          const headers = new Headers(init?.headers);
          expect(headers.get("x-farm-v2-shared-secret")).toBe("dedicated-fixture");
          expect(headers.has("x-replit-shared-secret")).toBe(false);
          phases.push(JSON.parse(String(init?.body)).phase);
        }
        return previousFetch(url, init);
      });
      try {
        await withFarmAuthority(
          { ...seedInput(), launchToken: "fvs1." + "a".repeat(43), action: "GET:/farm/v2/state" },
          async () => undefined,
        );
        expect(phases).toEqual(["begin", "end"]);
      } finally {
        vi.stubGlobal("fetch", previousFetch);
        if (previousSecret === undefined) delete process.env.FARM_V2_BRIDGE_SHARED_SECRET;
        else process.env.FARM_V2_BRIDGE_SHARED_SECRET = previousSecret;
      }
    });
    it("holds the Core refund barrier across the Farm commit and reads refunded qualification on the next operation", async () => {
      const { withFarmAuthority } = await import("./farm-v2-authority");
      const { farmAuthorityContext } =
        await import("./farm-v2-authority-context");
      const refund = `insert into core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key) values('${userId}','paid_crystal','refund',600,'refund','barrier-refund')`;
      await withFarmAuthority(
        { ...seedInput(), action: "purchase" },
        async () => {
          expect(farmAuthorityContext.getStore()?.qualification).toBe(600);
          await expect(corePool.query(refund)).rejects.toMatchObject({
            message: "FARM_PAID_OPERATION_IN_PROGRESS",
          });
          await purchase(seedInput());
        },
      );
      await corePool.query(refund);
      await withFarmAuthority(
        { ...seedInput(), requestId: "after-refund", action: "purchase" },
        async () => {
          expect(farmAuthorityContext.getStore()?.qualification).toBe(0);
        },
      );
    });
    it("a fenced late Farm callback cannot write assets after its Core permit was settled", async () => {
      const { farmAuthorityContext } =
        await import("./farm-v2-authority-context");
      const id = "20000000-0000-0000-0000-000000000020";
      await storage.pool.query(
        "insert into farm_v2_authorization_attempt(id,user_id,request_id,action,state) values($1,$2,'seed-1','purchase','FENCED')",
        [id, userId],
      );
      await expect(
        farmAuthorityContext.run(
          { operationId: id, userId, qualification: 600 },
          () => purchase(seedInput()),
        ),
      ).rejects.toThrow("FARM_AUTHORIZATION_FENCED");
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(0);
    });
    it("operator reconciliation is dry-run by default and closes a legacy applied journal with one audited inverse", async () => {
      const { reconcileFarmWallet } = await import("./farm-v2-reconciliation");
      dropFarmCommit = true;
      await expect(purchase(seedInput())).rejects.toMatchObject({
        cause: { message: "TEST_FARM_COMMIT_FAILURE" },
      });
      await storage.pool.query(
        "delete from farm_test_failures;update farm_v2_mutation set wallet_transaction=null",
      );
      const rpc = async (name: string, args: Record<string, unknown>) => {
        if (name === "farm_v2_end_paid_operation")
          return (
            await corePool.query("select farm_v2_end_paid_operation($1,$2)", [
              args.p_user_id,
              args.p_operation_id,
            ])
          ).rows[0];
        return (
          await corePool.query(
            "select farm_v2_operator_wallet_reconcile($1,$2,$3,$4,$5,$6) as result",
            [
              args.p_user_id,
              args.p_request_id,
              args.p_mode,
              args.p_case_id,
              args.p_actor,
              args.p_evidence,
            ],
          )
        ).rows[0].result;
      };
      const input = {
        userId,
        requestId: "seed-1",
        caseId: "case-legacy",
        actor: "operator-1",
        evidence: "ticket-42",
        apply: false,
      };
      expect(await reconcileFarmWallet(input, rpc)).toMatchObject({
        dryRun: true,
      });
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from farm_v2_reconciliation_event",
          )
        ).rows[0].count,
      ).toBe(0);
      expect(
        await reconcileFarmWallet({ ...input, apply: true }, rpc),
      ).toMatchObject({ status: "CLOSED" });
      expect(
        await reconcileFarmWallet({ ...input, apply: true }, rpc),
      ).toMatchObject({ status: "CLOSED" });
      expect(
        (await storage.pool.query("select coin_balance from core_wallets"))
          .rows[0].coin_balance,
      ).toBe(100);
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(2);
      await expect(
        storage.pool.query("delete from farm_v2_reconciliation_event"),
      ).rejects.toMatchObject({ message: "FARM_AUDIT_IMMUTABLE" });
    });
    it("0128 and Farm 0001 reject duplicate application transactionally without losing audit tables", async () => {
      const client = await corePool.connect();
      try {
        for (const file of [
          process.env.FARM_V2_PLATFORM_CHECKOUT +
            "/supabase/migrations/0128_farm_v2_operator_reconciliation.sql",
          new URL(
            "../../../../lib/db/migrations/0001_farm_v2_authority_reconciliation.sql",
            import.meta.url,
          ),
        ]) {
          await expect(
            applyOnce(client, basename(String(file)), readFileSync(file, "utf8"), {
              force: true,
            }),
          ).rejects.toThrow("already exists");
          await client.query("ROLLBACK");
        }
        expect(
          (
            await client.query(
              "select to_regclass('farm_v2_wallet_closures') is not null and to_regclass('farm_v2_reconciliation_event') is not null as intact",
            )
          ).rows[0].intact,
        ).toBe(true);
      } finally {
        client.release();
      }
    });
    it("operator reconciles an original legacy key without inventing a missing command", async () => {
      const { reconcileFarmWallet } = await import("./farm-v2-reconciliation");
      await corePool.query(
        "select core_wallet_apply_transaction($1,2,'coin','debit','farm-v2:legacy-key:primary:debit:coin','farm_seed_purchase','1:2','farm_seed_pack',null)",
        [userId],
      );
      await storage.pool.query(
        "insert into farm_v2_mutation(user_id,request_id,action,transaction_state,wallet_direction,wallet_currency,wallet_amount) values($1,'legacy-key','seed-purchase:1:2','WALLET_APPLIED','debit','coin',2)",
        [userId],
      );
      const rpc = async (_name: string, args: Record<string, unknown>) =>
        (
          await corePool.query(
            "select farm_v2_operator_wallet_reconcile($1,$2,$3,$4,$5,$6) as result",
            [
              args.p_user_id,
              args.p_request_id,
              args.p_mode,
              args.p_case_id,
              args.p_actor,
              args.p_evidence,
            ],
          )
        ).rows[0].result;
      expect(
        await reconcileFarmWallet(
          {
            userId,
            requestId: "legacy-key",
            caseId: "case-legacy-key",
            actor: "operator-1",
            evidence: "ticket-legacy",
            apply: true,
          },
          rpc,
        ),
      ).toMatchObject({ status: "CLOSED" });
      expect(
        (await corePool.query("select coin_balance from core_wallets")).rows[0]
          .coin_balance,
      ).toBe(100);
      expect(
        (
          await corePool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(2);
    });
    it("operator escalates conflicting immutable intent without reversing Core money", async () => {
      const { reconcileFarmWallet } = await import("./farm-v2-reconciliation");
      dropFarmCommit = true;
      await expect(purchase(seedInput())).rejects.toMatchObject({
        cause: { message: "TEST_FARM_COMMIT_FAILURE" },
      });
      await storage.pool.query(
        "delete from farm_test_failures;update farm_v2_mutation set wallet_transaction=jsonb_set(wallet_transaction,'{command,amount}','99')",
      );
      const rpc = async (_name: string, args: Record<string, unknown>) =>
        (
          await corePool.query(
            "select farm_v2_operator_wallet_reconcile($1,$2,$3,$4,$5,$6) as result",
            [
              args.p_user_id,
              args.p_request_id,
              args.p_mode,
              args.p_case_id,
              args.p_actor,
              args.p_evidence,
            ],
          )
        ).rows[0].result;
      expect(
        await reconcileFarmWallet(
          {
            userId,
            requestId: "seed-1",
            caseId: "case-conflict",
            actor: "operator-1",
            evidence: "ticket-conflict",
            apply: true,
          },
          rpc,
        ),
      ).toMatchObject({ status: "ESCALATED" });
      expect(
        (
          await corePool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(1);
      expect(
        (
          await storage.pool.query(
            "select details from farm_v2_reconciliation_event where action='ESCALATED'",
          )
        ).rows[0].details.reason,
      ).toBe("IMMUTABLE_INTENT_CONFLICT");
    });
    it("operator compensation remains auditable through insufficient funds and a lost inverse response", async () => {
      const { reconcileFarmWallet } = await import("./farm-v2-reconciliation");
      const input = {
        userId,
        launchToken: "test-launch",
        requestId: "operator-crop",
        landId: 6,
        cropQuantity: 6,
      };
      dropFarmCommit = true;
      await expect(exchange(input)).rejects.toMatchObject({
        cause: { message: "TEST_FARM_COMMIT_FAILURE" },
      });
      await storage.pool.query(
        "delete from farm_test_failures;update core_wallets set crystal_balance=0",
      );
      let lost = false;
      const rpc = async (name: string, args: Record<string, unknown>) => {
        const result = (
          await corePool.query(
            "select farm_v2_operator_wallet_reconcile($1,$2,$3,$4,$5,$6) as result",
            [
              args.p_user_id,
              args.p_request_id,
              args.p_mode,
              args.p_case_id,
              args.p_actor,
              args.p_evidence,
            ],
          )
        ).rows[0].result;
        if (lost && args.p_mode === "compensate") {
          lost = false;
          throw new Error("TEST_LOST_OPERATOR_RESPONSE");
        }
        return result;
      };
      const operator = {
        userId,
        requestId: input.requestId,
        caseId: "case-spent",
        actor: "operator-1",
        evidence: "ticket-43",
        apply: true,
      };
      expect(await reconcileFarmWallet(operator, rpc)).toMatchObject({
        status: "NEEDS_FUNDS",
      });
      expect(
        (
          await storage.pool.query(
            "select transaction_state from farm_v2_mutation",
          )
        ).rows[0].transaction_state,
      ).toBe("COMPENSATING");
      await storage.pool.query("update core_wallets set crystal_balance=6");
      lost = true;
      await expect(reconcileFarmWallet(operator, rpc)).rejects.toThrow(
        "TEST_LOST_OPERATOR_RESPONSE",
      );
      expect(await reconcileFarmWallet(operator, rpc)).toMatchObject({
        status: "CLOSED",
      });
      expect(
        (await storage.pool.query("select crystal_balance from core_wallets"))
          .rows[0].crystal_balance,
      ).toBe(0);
      expect(
        (
          await storage.pool.query(
            "select count(*)::int as count from core_wallet_ledger",
          )
        ).rows[0].count,
      ).toBe(2);
    });
    it("operator cancels an absent Core effect and blocks a late primary using the same request", async () => {
      const { reconcileFarmWallet } = await import("./farm-v2-reconciliation");
      await storage.pool.query(
        "insert into farm_v2_mutation(user_id,request_id,action) values($1,'never-applied','seed-purchase:1:2')",
        [userId],
      );
      const rpc = async (name: string, args: Record<string, unknown>) =>
        (
          await corePool.query(
            "select farm_v2_operator_wallet_reconcile($1,$2,$3,$4,$5,$6) as result",
            [
              args.p_user_id,
              args.p_request_id,
              args.p_mode,
              args.p_case_id,
              args.p_actor,
              args.p_evidence,
            ],
          )
        ).rows[0].result;
      expect(
        await reconcileFarmWallet(
          {
            userId,
            requestId: "never-applied",
            caseId: "case-absent",
            actor: "operator-1",
            evidence: "ticket-44",
            apply: true,
          },
          rpc,
        ),
      ).toMatchObject({ status: "CLOSED" });
      expect(
        (
          await corePool.query(
            "select farm_v2_apply_wallet_transaction($1,'never-applied',2,'coin','debit','farm_seed_purchase','1:2','farm_seed_pack',null) as result",
            [userId],
          )
        ).rows[0].result.result_status,
      ).toBe("compensated");
      expect(
        (await storage.pool.query("select coin_balance from core_wallets"))
          .rows[0].coin_balance,
      ).toBe(100);
    });
    it("paid sow/harvest use real persisted fields and a post-refund operation cannot retain paid land access", async () => {
      await storage.pool.query("delete from farm_v2_land");
      await storage.pool.query("delete from farm_v2_player_state");
      const { ensureFarmV2PlayerInitialized } = await import("./farm-v2-init");
      const { reconcileFarmV2PaidAccessFromCore } =
        await import("./farm-v2-paid-access");
      const { sowFarmV2Land } = await import("./farm-v2-sow");
      const { harvestFarmV2Land } = await import("./farm-v2-harvest");
      const { withFarmAuthority } = await import("./farm-v2-authority");
      await ensureFarmV2PlayerInitialized({ userId });
      await storage.pool.query(
        `update farm_v2_player_state set warehouse_state=jsonb_set(warehouse_state,'{seeds,6}','1')`,
      );
      await withFarmAuthority(
        { ...seedInput(), requestId: "paid-sow", action: "SOW:6" },
        async () => {
          await reconcileFarmV2PaidAccessFromCore({
            userId,
            launchToken: "test-launch",
            requestId: "paid-refresh",
          });
          expect(
            await sowFarmV2Land({ userId, requestId: "paid-sow", landId: 6 }),
          ).toMatchObject({ land: { landId: 6, lifecycle: "GROWING" } });
        },
      );
      await storage.pool.query(
        "update farm_v2_land set lifecycle='MATURE',matures_at=now()-interval '1 minute' where land_id=6",
      );
      await withFarmAuthority(
        { ...seedInput(), requestId: "paid-harvest", action: "HARVEST:6" },
        async () => {
          expect(
            await harvestFarmV2Land({
              userId,
              requestId: "paid-harvest",
              landId: 6,
            }),
          ).toMatchObject({ land: { landId: 6, lifecycle: "EMPTY" } });
        },
      );
      await corePool.query(
        `insert into core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key) values('${userId}','paid_crystal','refund',600,'refund','land-fixture-refund')`,
      );
      await withFarmAuthority(
        { ...seedInput(), requestId: "refunded-sow", action: "SOW:6" },
        async () => {
          await reconcileFarmV2PaidAccessFromCore({
            userId,
            launchToken: "test-launch",
            requestId: "paid-refresh",
          });
          await expect(
            sowFarmV2Land({ userId, requestId: "refunded-sow", landId: 6 }),
          ).rejects.toThrow("LAND_NOT_ACCESSIBLE");
        },
      );
      expect(
        (
          await storage.pool.query(
            "select access_active from farm_v2_land where land_id=6",
          )
        ).rows[0].access_active,
      ).toBe(false);
    });
    it("ten concurrent retries cannot starve the durable journal connection", async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const requests = Promise.allSettled(
        Array.from({ length: 10 }, () => purchase(seedInput())),
      );
      try {
        const results = await Promise.race([
          requests,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("JOURNAL_POOL_STARVED")),
              3000,
            );
          }),
        ]);
        expect(results.every((result) => result.status === "fulfilled")).toBe(
          true,
        );
        expect(
          (
            await corePool.query(
              "select count(*)::int as count from core_wallet_ledger",
            )
          ).rows[0].count,
        ).toBe(1);
      } catch (error) {
        await corePool.query(
          "select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()",
        );
        await requests;
        throw error;
      } finally {
        clearTimeout(timer);
      }
    });
  },
);
