import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

const { sweep } = vi.hoisted(() => ({ sweep: vi.fn() }));

// The route module must never construct a real database pool.
vi.mock("@workspace/db", () => ({
  pool: { query: vi.fn(), connect: vi.fn() },
}));
// Only the database-backed runner is replaced. The queue's own lease, retry and
// compensation behaviour is covered by the isolated-Postgres integration suite.
vi.mock("../lib/farm-v2-recovery-queue", () => ({
  runFarmV2RecoverySweep: sweep,
}));
vi.mock("../lib/farm-v2-quick-action", () => ({ runFarmV2QuickAction: vi.fn() }));
vi.mock("../lib/farm-v2-init", () => ({ ensureFarmV2PlayerInitialized: vi.fn() }));
vi.mock("../lib/farm-v2-platform", () => ({
  requestFarmV2PlatformSession: vi.fn(),
  farmV2PlatformConnection: vi.fn(),
}));
vi.mock("../lib/farm-v2-authority", () => ({ withFarmAuthority: vi.fn() }));
vi.mock("../lib/farm-v2-sow", () => ({ sowFarmV2Land: vi.fn() }));
vi.mock("../lib/farm-v2-coin-land-unlock", () => ({ purchaseFarmV2CoinLand: vi.fn() }));
vi.mock("../lib/farm-v2-harvest", () => ({ harvestFarmV2Land: vi.fn() }));
vi.mock("../lib/farm-v2-talisman", () => ({ useFarmV2Talisman: vi.fn() }));
vi.mock("../lib/farm-v2-seed-purchase", () => ({ purchaseFarmV2SeedPacks: vi.fn() }));
vi.mock("../lib/farm-v2-crop-exchange", () => ({ exchangeFarmV2Crops: vi.fn() }));
vi.mock("../lib/farm-v2-paid-access", () => ({ reconcileFarmV2PaidAccessFromCore: vi.fn() }));
vi.mock("../lib/farm-v2-gameplay", () => ({
  claimFarmV2ChaosSeeds: vi.fn(),
  configureFarmV2Farmer: vi.fn(),
  settleFarmV2Farmer: vi.fn(),
}));
vi.mock("../lib/farm-v2-friend-actions", () => ({ mutateFarmV2Friend: vi.fn() }));
vi.mock("../lib/farm-v2-friend-authority", () => ({ withFarmFriendAuthority: vi.fn() }));
vi.mock("../lib/farm-v2-workshop", () => ({ mutateFarmV2Workshop: vi.fn() }));
vi.mock("../lib/farm-v2-idempotency", () => ({ runFarmV2IdempotentMutation: vi.fn() }));
vi.mock("../lib/farm-v2-friends", () => ({
  readFarmV2Friends: vi.fn(),
  readReleasedFriendRosterStatus: vi.fn(),
  visitFarmV2Cave: vi.fn(),
}));

import router from "./farm-v2";

const VERCEL_SECRET = "vercel-cron-secret";
const OPERATOR_SECRET = "operator-secret";
const SWEEP_RESULT = { claimed: 2, done: 1, retried: 1, abandoned: 0, failed: 0 };

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api", router);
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
  vi.resetAllMocks();
});

const sweepUrl = () => `${base}/api/farm/v2/recovery/sweep`;

it("serves the sweep to a Vercel Cron GET carrying the CRON_SECRET bearer", async () => {
  vi.stubEnv("CRON_SECRET", VERCEL_SECRET);
  sweep.mockResolvedValue(SWEEP_RESULT);
  const response = await fetch(sweepUrl(), {
    method: "GET",
    headers: { authorization: `Bearer ${VERCEL_SECRET}` },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(SWEEP_RESULT);
  expect(sweep).toHaveBeenCalledTimes(1);
  expect(sweep).toHaveBeenCalledWith({ limit: 20 });
});

it("still serves the manual entry that posts the recovery key", async () => {
  vi.stubEnv("FARM_V2_RECOVERY_CRON_SECRET", OPERATOR_SECRET);
  sweep.mockResolvedValue(SWEEP_RESULT);
  const response = await fetch(sweepUrl(), {
    method: "POST",
    headers: { "x-farm-recovery-key": OPERATOR_SECRET },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(SWEEP_RESULT);
  expect(sweep).toHaveBeenCalledTimes(1);
});

it.each([
  ["no credential", {}],
  ["an empty bearer", { authorization: "Bearer " }],
  ["a wrong bearer", { authorization: "Bearer not-the-secret" }],
  ["a wrong recovery key", { "x-farm-recovery-key": "not-the-secret" }],
])("refuses a GET with %s and never runs the sweep", async (_name, headers) => {
  vi.stubEnv("CRON_SECRET", VERCEL_SECRET);
  vi.stubEnv("FARM_V2_RECOVERY_CRON_SECRET", OPERATOR_SECRET);
  const response = await fetch(sweepUrl(), { method: "GET", headers });
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "RECOVERY_SWEEP_FORBIDDEN" });
  expect(sweep).not.toHaveBeenCalled();
});

it("fails closed when no secret is configured", async () => {
  vi.stubEnv("CRON_SECRET", "");
  vi.stubEnv("FARM_V2_RECOVERY_CRON_SECRET", "");
  const response = await fetch(sweepUrl(), {
    method: "GET",
    headers: { authorization: `Bearer ${VERCEL_SECRET}` },
  });
  expect(response.status).toBe(403);
  expect(sweep).not.toHaveBeenCalled();
});

it("does not let one configured secret stand in for the other", async () => {
  vi.stubEnv("CRON_SECRET", VERCEL_SECRET);
  vi.stubEnv("FARM_V2_RECOVERY_CRON_SECRET", "");
  const response = await fetch(sweepUrl(), {
    method: "GET",
    headers: { authorization: `Bearer ${OPERATOR_SECRET}` },
  });
  expect(response.status).toBe(403);
  expect(sweep).not.toHaveBeenCalled();
});

it("ignores caller supplied parameters", async () => {
  vi.stubEnv("CRON_SECRET", VERCEL_SECRET);
  sweep.mockResolvedValue(SWEEP_RESULT);
  const response = await fetch(`${sweepUrl()}?limit=100&owner=attacker`, {
    method: "GET",
    headers: { authorization: `Bearer ${VERCEL_SECRET}` },
  });
  expect(response.status).toBe(200);
  expect(sweep).toHaveBeenCalledWith({ limit: 20 });
});
