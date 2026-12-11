import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
const { initialize, session, authority } = vi.hoisted(() => ({
  initialize: vi.fn(),
  session: vi.fn(),
  authority: vi.fn(),
}));
// Entry-gate tests must never construct a real database pool.
vi.mock("@workspace/db", () => ({
  pool: { query: vi.fn(), connect: vi.fn() },
}));
vi.mock("../lib/farm-v2-quick-action", () => ({ runFarmV2QuickAction: vi.fn() }));
vi.mock("../lib/farm-v2-init", () => ({
  ensureFarmV2PlayerInitialized: initialize,
}));
vi.mock("../lib/farm-v2-platform", () => ({
  requestFarmV2PlatformSession: session,
  farmV2PlatformConnection: vi.fn(),
}));
vi.mock("../lib/farm-v2-authority", () => ({ withFarmAuthority: authority }));
vi.mock("../lib/farm-v2-sow", () => ({ sowFarmV2Land: vi.fn() }));
vi.mock("../lib/farm-v2-coin-land-unlock", () => ({
  purchaseFarmV2CoinLand: vi.fn(),
}));
vi.mock("../lib/farm-v2-harvest", () => ({ harvestFarmV2Land: vi.fn() }));
vi.mock("../lib/farm-v2-talisman", () => ({ useFarmV2Talisman: vi.fn() }));
vi.mock("../lib/farm-v2-mystic-pot-upgrade", () => ({ useFarmV2MysticPotUpgrade: vi.fn(), useFarmV2PlanterUpgrade: vi.fn(), validFarmPlanterUpgradeItem: vi.fn(), validFarmMysticPotId: vi.fn() }));
vi.mock("../lib/farm-v2-seed-purchase", () => ({
  purchaseFarmV2SeedPacks: vi.fn(),
}));
vi.mock("../lib/farm-v2-crop-exchange", () => ({
  exchangeFarmV2Crops: vi.fn(),
}));
vi.mock("../lib/farm-v2-paid-access", () => ({
  reconcileFarmV2PaidAccessFromCore: vi.fn(),
}));
vi.mock("../lib/farm-v2-gameplay", () => ({
  claimFarmV2ChaosSeeds: vi.fn(),
  configureFarmV2Farmer: vi.fn(),
  settleFarmV2Farmer: vi.fn(),
}));
vi.mock("../lib/farm-v2-friend-actions", () => ({
  mutateFarmV2Friend: vi.fn(),
}));
vi.mock("../lib/farm-v2-friend-authority", () => ({
  withFarmFriendAuthority: vi.fn(),
}));
vi.mock("../lib/farm-v2-workshop", () => ({ mutateFarmV2Workshop: vi.fn() }));
vi.mock("../lib/farm-v2-friends", () => ({
  readFarmV2Friends: vi.fn(),
  visitFarmV2Cave: vi.fn(),
}));
import router from "./farm-v2";
let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api", router);
  app.get("/farm", (_req, res) => res.send("V1"));
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(
  () =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    ),
);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
beforeEach(() => {
  vi.stubEnv("FARM_V2_LOCAL_COINS_ENABLED", "0");
  vi.stubEnv("FARM_V2_IDENTITY_CACHE_ENABLED", "0");
});
const paths = [
  "state",
  "workshop",
  "friends",
  "friends/someone/cave",
  "friends/someone/actions",
  "chaos/claim",
  "farmer/1",
  "session",
  "lands/6/sow",
  "lands/6/harvest",
  "seeds/6/purchase",
  "crops/6/exchange",
  "consumables/use",
  "consumables/mystic-pot",
  "consumables/planter-upgrade",
  "internal/effective-paid/reconcile",
];
it.each(paths)(
  "disabled entry blocks direct API %s with explicit parameters and credentials",
  async (path) => {
    vi.stubEnv("FARM_V2_ENTRY_ENABLED", "0");
    const response = await fetch(`${base}/api/farm/v2/${path}?farmV2=1`, {
      method: path === "state" ? "GET" : "POST",
      headers: {
        authorization: "Bearer credential",
        "content-type": "application/json",
      },
      ...(path !== "state"
        ? { body: JSON.stringify({ action: "exchange", farmV2: 1 }) }
        : {}),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "FARM_V2_ENTRY_DISABLED" });
    expect(initialize).not.toHaveBeenCalled();
    expect(session).not.toHaveBeenCalled();
    expect(authority).not.toHaveBeenCalled();
  },
);
it.each([undefined, "", "true"])("flag %s defaults to closed", async (flag) => {
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", flag);
  const response = await fetch(`${base}/api/farm/v2/state`);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "FARM_V2_ENTRY_DISABLED" });
});
it.each(["state", "session", "consumables", "consumables/use"])(
  "enabled entry still rejects unauthenticated %s",
  async (path) => {
    vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
    const response = await fetch(`${base}/api/farm/v2/${path}`, {
      method: path === "state" ? "GET" : "POST",
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "MISSING_LAUNCH_TOKEN" });
  },
);
it("enabled entry allows authenticated session exchange through platform verification", async () => {
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
  session.mockResolvedValue({ sessionToken: "verified" });
  const response = await fetch(`${base}/api/farm/v2/session`, {
    method: "POST",
    headers: {
      authorization: "Bearer credential",
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "exchange" }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ sessionToken: "verified" });
  expect(session).toHaveBeenCalledWith("credential", "exchange");
});
it("closed entry preserves revocation verification and does not intercept V1", async () => {
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "0");
  session.mockResolvedValue({ revoked: true });
  const response = await fetch(`${base}/api/farm/v2/session`, {
    method: "POST",
    headers: {
      authorization: "Bearer credential",
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "revoke" }),
  });
  expect(response.status).toBe(200);
  expect(session).toHaveBeenCalledWith("credential", "revoke");
  const anonymous = await fetch(`${base}/api/farm/v2/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "revoke" }),
  });
  expect(anonymous.status).toBe(401);
  expect(await (await fetch(`${base}/farm`)).text()).toBe("V1");
});

it("platform closure overrides the farm flag for a previously issued direct launch", async () => {
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
  vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
  vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input).startsWith("https://platform.test")) {
      expect(JSON.parse(String(init?.body))).toEqual({
        launchToken: "credential",
        farmV2: true,
      });
      return new Response(JSON.stringify({ error: "FARM_V2_ENTRY_DISABLED" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }
    return originalFetch(input, init);
  });
  const response = await fetch(`${base}/api/farm/v2/state?farmV2=1`, {
    headers: { authorization: "Bearer credential" },
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "FARM_V2_ENTRY_DISABLED" });
  expect(initialize).not.toHaveBeenCalled();
  expect(authority).not.toHaveBeenCalled();
});

it.each([
  { operation: "sow", recent: true },
  { operation: "sow", recent: false },
  { operation: "harvest", recent: true },
  { operation: "harvest", recent: false },
])(
  "$operation uses recent paid qualification when available ($recent)",
  async ({ operation, recent }) => {
    const { pool } = await import("@workspace/db");
    const { sowFarmV2Land } = await import("../lib/farm-v2-sow");
    const { harvestFarmV2Land } = await import("../lib/farm-v2-harvest");
    const { reconcileFarmV2PaidAccessFromCore } =
      await import("../lib/farm-v2-paid-access");
    const { farmAuthorityContext } =
      await import("../lib/farm-v2-authority-context");
    const userId = "00000000-0000-0000-0000-000000000001";
    vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
    vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
    vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
    const originalFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      String(input).startsWith("https://platform.test")
        ? Response.json({ userId, appId: "qiankun-futian" })
        : originalFetch(input, init),
    );
    vi.mocked(pool.query).mockResolvedValueOnce({
      rows: recent ? [{}] : [],
    } as never);
    vi.mocked(sowFarmV2Land).mockResolvedValueOnce({} as never);
    vi.mocked(harvestFarmV2Land).mockResolvedValueOnce({} as never);
    authority.mockImplementationOnce(async (_input, run) =>
      farmAuthorityContext.run(
        { userId, operationId: "test", qualification: 600 },
        run,
      ),
    );
    const response = await fetch(`${base}/api/farm/v2/lands/4/${operation}`, {
      method: "POST",
      headers: {
        authorization: "Bearer credential",
        "x-request-id": "sow-test",
      },
    });
    expect(response.status).toBe(200);
    expect(authority).toHaveBeenCalledTimes(recent ? 0 : 1);
    expect(reconcileFarmV2PaidAccessFromCore).toHaveBeenCalledTimes(
      recent ? 0 : 1,
    );
    expect(
      operation === "sow" ? sowFarmV2Land : harvestFarmV2Land,
    ).toHaveBeenCalledWith({ userId, requestId: "sow-test", landId: 4 });
  },
);

it("seed purchase keeps wallet transaction authority even with recent paid qualification", async () => {
  const { pool } = await import("@workspace/db");
  const { purchaseFarmV2SeedPacks } =
    await import("../lib/farm-v2-seed-purchase");
  const { farmAuthorityContext } =
    await import("../lib/farm-v2-authority-context");
  const userId = "00000000-0000-0000-0000-000000000001";
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
  vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
  vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
    String(input).startsWith("https://platform.test")
      ? Response.json({ userId, appId: "qiankun-futian" })
      : originalFetch(input, init),
  );
  vi.mocked(pool.query).mockResolvedValue({ rows: [{}] } as never);
  authority.mockImplementation(async (_input, run) =>
    farmAuthorityContext.run(
      {
        userId,
        operationId: "00000000-0000-4000-8000-000000000002",
        qualification: 600,
      },
      run,
    ),
  );
  // The real Core wallet contract requires an operation UUID, independently
  // of the cached six-hour paid-land qualification.
  vi.mocked(purchaseFarmV2SeedPacks).mockImplementation(async () => {
    if (!farmAuthorityContext.getStore()?.operationId)
      throw new Error("INVALID_FARM_WALLET_OPERATION");
    return { seedsAdded: 20 } as never;
  });
  const response = await fetch(`${base}/api/farm/v2/seeds/1/purchase`, {
    method: "POST",
    headers: {
      authorization: "Bearer credential",
      "content-type": "application/json",
      "x-request-id": "seed-authority-regression",
    },
    body: JSON.stringify({ packs: 1 }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ seedsAdded: 20 });
});

it.each([
  { recent: true, refreshPaid: false },
  { recent: false, refreshPaid: false },
  { recent: true, refreshPaid: true },
])(
  "state returns settled data (recent=$recent explicit refresh=$refreshPaid)",
  async ({ recent, refreshPaid }) => {
    const refreshFromCore = !recent || refreshPaid;
    const { pool } = await import("@workspace/db");
    const { settleFarmV2Farmer } = await import("../lib/farm-v2-gameplay");
    const { reconcileFarmV2PaidAccessFromCore } =
      await import("../lib/farm-v2-paid-access");
    const { farmAuthorityContext } =
      await import("../lib/farm-v2-authority-context");
    const userId = "00000000-0000-0000-0000-000000000001";
    vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
    vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
    vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
    const originalFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      String(input).startsWith("https://platform.test")
        ? Response.json({ userId, appId: "qiankun-futian" })
        : originalFetch(input, init),
    );
    vi.mocked(pool.query).mockResolvedValue({
      rows: recent ? [{}] : [],
    } as never);
    authority.mockImplementation(async (_input, run) =>
      farmAuthorityContext.run(
        {
          userId,
          operationId: "00000000-0000-4000-8000-000000000003",
          qualification: refreshPaid ? 1000 : 600,
        },
        run,
      ),
    );
    let paid = recent ? 99 : 0;
    vi.mocked(reconcileFarmV2PaidAccessFromCore).mockImplementation(async () => {
      paid = farmAuthorityContext.getStore()?.qualification ?? paid;
      return {} as never;
    });
    let settled = false;
    vi.mocked(settleFarmV2Farmer).mockImplementation(async () => {
      settled = true;
      return {} as never;
    });
    initialize.mockImplementation(async () => ({
      player: {
        crops: settled ? 20 : 0,
        effectivePaidCrystals: paid,
        warehouseState: {workshop:{pots:[
          {id:"displayed",species:6,grade:"天",displayed:settled},
          {id:"storage",species:4,grade:"神",displayed:false},
        ]}},
      },
      lands: [],
    }));
    const response = await fetch(`${base}/api/farm/v2/state${refreshPaid ? "?refreshPaid=1" : ""}`, {
      headers: { authorization: "Bearer credential" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      player: {crops:20,effectivePaidCrystals:refreshPaid ? 1000 : recent ? 99 : 600},
      lands: [],
      caveLingyun: {
        total:15,max:120,lightTier:0,unlockedCount:1,nextRequired:5,
        displayed: expect.arrayContaining([
          {species:6,grade:"天",contribution:15},
          {species:4,grade:null,contribution:0},
        ]),
      },
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(authority).toHaveBeenCalledTimes(refreshFromCore ? 1 : 0);
    expect(reconcileFarmV2PaidAccessFromCore).toHaveBeenCalledTimes(
      refreshFromCore ? 1 : 0,
    );
    expect(initialize).toHaveBeenCalledTimes(refreshFromCore ? 2 : 1);
  },
);
it.each([false, true])(
  "local seed settlement avoids central authority except for an original legacy wallet intent (%s)",
  async (legacy) => {
    const { pool } = await import("@workspace/db");
    const { purchaseFarmV2SeedPacks } =
      await import("../lib/farm-v2-seed-purchase");
    vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
    vi.stubEnv("FARM_V2_LOCAL_COINS_ENABLED", "1");
    vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
    vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test");
    const originalFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      String(input).startsWith("https://platform.test")
        ? Response.json({ userId: "u", appId: "qiankun-futian" })
        : originalFetch(input, init),
    );
    vi.mocked(pool.query).mockImplementation(
      async (text: any) =>
        ({
          rows: String(text).includes("wallet_transaction->'command'")
            ? legacy
              ? [{}]
              : []
            : [{}],
        }) as never,
    );
    authority.mockImplementation(async (_input, run) => run());
    vi.mocked(purchaseFarmV2SeedPacks).mockResolvedValue({
      seedsAdded: 20,
    } as never);
    const response = await fetch(`${base}/api/farm/v2/seeds/1/purchase`, {
      method: "POST",
      headers: {
        authorization: "Bearer credential",
        "content-type": "application/json",
        "x-request-id": "local-seeds",
      },
      body: JSON.stringify({ packs: 1 }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ seedsAdded: 20 });
    expect(authority).toHaveBeenCalledTimes(legacy ? 1 : 0);
  },
);

it.each([
  { pet: "辟邪狻猊", expires: "valid", qualifies: 0, active: "辟邪狻猊", boost: 30, owned: ["辟邪狻猊"] },
  { pet: "辟邪狻猊", expires: "absent", qualifies: 0, active: null, boost: 0, owned: ["辟邪狻猊"] },
  { pet: "辟邪狻猊", expires: "past", qualifies: 0, active: null, boost: 0, owned: ["辟邪狻猊"] },
  { pet: "尋星犬", expires: "valid", qualifies: 0, active: "尋星犬", boost: 0, owned: ["尋星犬"] },
  { pet: "乾坤麒麟", expires: "valid", qualifies: 799, active: "乾坤麒麟", boost: 0, owned: ["噬時諦聽", "乾坤麒麟"] },
  { pet: "乾坤麒麟", expires: "valid", qualifies: 449, active: null, boost: 0, owned: [] },
  { pet: "unknown", expires: "valid", qualifies: 0, active: null, boost: 0, owned: [] },
])("projects only verified current spirit state for $pet with $expires expiry and $qualifies paid access", async ({pet, expires, qualifies, active, boost, owned}) => {
  const { pool } = await import("@workspace/db");
  const userId = "00000000-0000-0000-0000-000000000001";
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
  vi.stubEnv("FARM_V2_SPIRIT_YIELD_ENABLED", "1"); // This isolated release still must not claim any yield boost.
  vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
  vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => String(input).startsWith("https://platform.test")
    ? Response.json({ userId, appId: "qiankun-futian" }) : originalFetch(input, init));
  vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{}] } as never);
  const until = expires === "absent" ? null : Date.now() + (expires === "valid" ? 60000 : -60000);
  const petState = { owned: [pet], activePetId: pet, activeUntil: until };
  initialize.mockResolvedValueOnce({ player: { userId, effectivePaidCrystals: qualifies, petState, warehouseState: {} }, lands: [] });
  const response = await fetch(base + "/api/farm/v2/state", { headers: { authorization: "Bearer credential" } });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({
    player: { petState },
    spiritOverview: { active: active ? { id: active, untilMs: until } : null, owned, borrowProtectionPercent: boost, fixedYieldEnabled: false, fields: [] },
  });
  expect(initialize).toHaveBeenCalledTimes(1);
  expect(pool.query).toHaveBeenCalledTimes(1);
});

it("adds the committed spirit status only to requested mutation snapshots, not the saved receipt", async () => {
  const { pool } = await import("@workspace/db");
  const { harvestFarmV2Land } = await import("../lib/farm-v2-harvest");
  const { settleFarmV2Farmer } = await import("../lib/farm-v2-gameplay");
  const userId = "00000000-0000-0000-0000-000000000001";
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
  vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
  vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => String(input).startsWith("https://platform.test")
    ? Response.json({ userId, appId: "qiankun-futian" }) : original(input, init));
  vi.mocked(pool.query).mockResolvedValue({ rows: [{}] } as never);
  const receipt = Object.freeze({ replayed: true, creditedQuantity: 3 });
  vi.mocked(harvestFarmV2Land).mockResolvedValue(receipt as never);
  const until = Date.now() + 60000;
  const stored = { player: { userId, effectivePaidCrystals: 0, petState: {
    owned: ["辟邪狻猊"], activePetId: "辟邪狻猊", activeUntil: until,
  } }, lands: [] };
  initialize.mockResolvedValue(stored);
  const call = (suffix: string) => fetch(base + "/api/farm/v2/lands/4/harvest" + suffix, {
    method: "POST", headers: { authorization: "Bearer credential", "x-request-id": "readonly-spirit-test" },
  });
  expect(await (await call("")).json()).toEqual(receipt);
  expect(initialize).not.toHaveBeenCalled();
  expect(settleFarmV2Farmer).not.toHaveBeenCalled();
  const carry = [{ landId: 2, cropHundredths: 1848, creditedQuantity: 18, carryIn: 0, carryOut: 48 }];
  vi.mocked(settleFarmV2Farmer).mockResolvedValueOnce({ harvestCarry: carry } as never);
  const updated = await call("?snapshot=1");
  expect(updated.status).toBe(200);
  expect(await updated.json()).toEqual({ ...receipt, snapshot: {
    ...stored, farmerHarvestCarry: carry, spiritOverview: {
      active: { id: "辟邪狻猊", untilMs: until },
      owned: ["辟邪狻猊"], borrowProtectionPercent: 30, fixedYieldEnabled: false, fields: [],
    },
  } });
  expect(initialize).toHaveBeenCalledTimes(1);
  expect(settleFarmV2Farmer).toHaveBeenCalledTimes(1);
  expect(receipt).not.toHaveProperty("snapshot");
});

it.each([false, true])("keeps Earth vouchers separate from Earth upgrade stock when upgrade usable is %s", async (usable) => {
  const { pool } = await import("@workspace/db");
  const userId = "00000000-0000-0000-0000-000000000001";
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
  vi.stubEnv("FARM_V2_TALISMAN_ENABLED", "0");
  vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
  vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
    String(input).startsWith("https://platform.test")
      ? Response.json({ userId, appId: "qiankun-futian" })
      : original(input, init));
  vi.mocked(pool.query).mockImplementation((async (statement: string) => {
    if (statement.includes("read_consumables($1)")) {
      return { rows: [{ result: { status: "ready", items: { earth_upgrade: 0, mystic_upgrade: 1 } },
        planter_upgrade_usable: usable, planter_upgrade_readable: true }] };
    }
    if (statement.includes("to_regprocedure('farm_v2_rewards.read_earth_pot_voucher_balance(text)')")) {
      return { rows: [{ enabled: true }] };
    }
    if (statement.includes("read_earth_pot_voucher_balance($1)")) {
      return { rows: [{ result: { status: "ready", quantity: 5 } }] };
    }
    if (statement.includes("read_planter_upgrades($1)")) {
      return { rows: [{ result: { status: "ready", earth_upgrade: 2 } }] };
    }
    return { rows: [{}] };
  }) as never);
  const response = await fetch(base + "/api/farm/v2/consumables", { headers: { authorization: "Bearer credential" } });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ planterUpgradeUsable: usable, random_earth_pot: 5, earth_upgrade: 2, mystic_upgrade: 1 });
});

it("unauthenticated callers cannot get bonus data and the rejection is uncached", async () => {
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
  const { readFarmV2Friends } = await import("../lib/farm-v2-friends");
  const result = await fetch(`${base}/api/farm/v2/bonuses`);
  expect(result.status).toBe(401);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(readFarmV2Friends).not.toHaveBeenCalled();
});

it("bonus snapshot uses only the verified session and opens no mutation or local database transaction", async () => {
  vi.stubEnv("FARM_V2_ENTRY_ENABLED", "1");
  vi.stubEnv("PLATFORM_BASE_URL", "https://platform.test");
  vi.stubEnv("REPLIT_APP_SHARED_SECRET", "test-only");
  const { readFarmV2Friends } = await import("../lib/farm-v2-friends");
  const { pool } = await import("@workspace/db");
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
    String(input).startsWith("https://platform.test")
      ? Promise.resolve(Response.json({ userId: "00000000-0000-4000-8000-000000000001", appId: "qiankun-futian" }))
      : realFetch(input, init),
  );
  vi.mocked(readFarmV2Friends).mockResolvedValue({
    friends: Array.from({ length: 5 }, (_, i) => ({ id: `abcdef00-0000-4000-8000-${String(i).padStart(12, "0")}` })),
  });
  const result = await fetch(`${base}/api/farm/v2/bonuses?activeFriendCount=999&userId=other&targetId=other`, {
    headers: { authorization: "Bearer verified" },
  });
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(await result.json()).toEqual({
    fieldBonusSources: {
      activities: [],
      friendship: { activeFriendCount: 5, applied: false, growthPercent: 1, harvestPercent: 1 },
    },
  });
  expect(readFarmV2Friends).toHaveBeenCalledExactlyOnceWith("verified");
  expect(pool.connect).not.toHaveBeenCalled();
  expect(pool.query).not.toHaveBeenCalled();
  expect(authority).not.toHaveBeenCalled();

  // A bridge error is not equivalent to an authoritative zero friend count.
  vi.mocked(readFarmV2Friends).mockRejectedValueOnce(new Error("PRIVATE_BRIDGE_DETAILS"));
  const failed = await fetch(`${base}/api/farm/v2/bonuses`, {headers:{authorization:"Bearer verified"}});
  expect(failed.status).toBe(503);
  expect(failed.headers.get("cache-control")).toBe("private, no-store");
  expect(await failed.json()).toEqual({error:"FARM_BONUS_AUTHORITY_UNAVAILABLE"});
});
