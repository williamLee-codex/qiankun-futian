import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";

const url = process.env.FARM_FORMATION_PG16_FIXTURE;
it.skipIf(!url)("fails closed on an unavailable or unconfigured achievement authority and persists only existing legacy rights", async () => {
  const endpoint = new URL(url!);
  if (endpoint.protocol !== "postgresql:" || endpoint.hostname !== "127.0.0.1" ||
      endpoint.pathname !== "/farm_formation_pg16_fixture" || !endpoint.port || endpoint.search) throw Error("LOCAL_FORMATION_FIXTURE_REQUIRED");
  vi.stubEnv("DATABASE_URL", url);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("FARM_V2_LOCAL_COINS_ENABLED", "0");
  const { pool } = await import("@workspace/db");
  const { farmV2WalletJournalPool } = await import("./farm-v2-wallet-saga");
  const token = "fvs1." + randomBytes(32).toString("base64url");
  const secret = randomBytes(32).toString("hex");
  let reply: { status: number; body: unknown } = { status: 503, body: {} };
  let calls = 0;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (req.method !== "POST" || req.url !== "/api/replit/farm-v2/formations" ||
        req.headers["x-farm-v2-shared-secret"] !== secret || payload.launchToken !== token) {
      res.writeHead(401).end();
      return;
    }
    calls += 1;
    res.writeHead(reply.status, { "Content-Type": "application/json" }).end(JSON.stringify(reply.body));
  });
  try {
    const { mutateFarmV2Workshop } = await import("./farm-v2-workshop");
    const { rows: [guard] } = await pool.query("select host(inet_server_addr()) host,current_database() db,current_setting('server_version_num')::int/10000 major");
    expect(guard).toEqual({ host: "127.0.0.1", db: "farm_formation_pg16_fixture", major: 16 });
    await pool.query(`
      create table farm_v2_player_state(
        user_id text primary key, first_farm_entered_at timestamptz, effective_paid_crystals integer not null default 0,
        access_state jsonb not null,warehouse_state jsonb not null,mission_state jsonb not null,pet_state jsonb not null,
        farmer_state jsonb not null,chaos_seed_state jsonb,updated_at timestamptz default now());
      create table farm_v2_mutation(
        user_id text,request_id text,action text not null,response jsonb,transaction_state text not null default 'PENDING',
        wallet_direction text,wallet_currency text,wallet_amount integer,wallet_transaction jsonb,failure_code text,
        updated_at timestamptz default now(),created_at timestamptz default now(),primary key(user_id,request_id));`);
    const owner = randomUUID();
    const legacy = { id: "PROP_FORM_RPG_01", expiresAt: null };
    const purchased = { id: "FORMATION_PREMIUM_V2", expiresAt: null };
    const warehouse = { workshop: { pots: [], decor: [], potGallery: {}, decorGallery: {}, materials: {},
      formations: [legacy, purchased], activeFormation: purchased.id } };
    await pool.query("insert into farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,'{}',$2,'{}','{}','{}')", [owner, warehouse]);
    const claim = () => mutateFarmV2Workshop({ userId: owner, requestId: "achievement-claim", launchToken: token, command: { kind: "claimAchievementFormations" } });
    const read = async () => (await pool.query("select warehouse_state from farm_v2_player_state where user_id=$1", [owner])).rows[0].warehouse_state;
    const receipts = async () => (await pool.query("select transaction_state,wallet_amount from farm_v2_mutation where user_id=$1", [owner])).rows;
    vi.stubEnv("PLATFORM_BASE_URL", undefined);
    vi.stubEnv("FARM_V2_BRIDGE_SHARED_SECRET", undefined);
    vi.stubEnv("REPLIT_APP_SHARED_SECRET", undefined);
    await expect(claim()).rejects.toThrow("FARM_SESSION_NOT_CONFIGURED");
    expect(await read()).toEqual(warehouse);
    expect(await receipts()).toEqual([]);

    await new Promise<void>((ok, bad) => server.listen(0, "127.0.0.1", ok).once("error", bad));
    vi.stubEnv("PLATFORM_BASE_URL", "http://127.0.0.1:" + (server.address() as AddressInfo).port);
    vi.stubEnv("FARM_V2_BRIDGE_SHARED_SECRET", secret);
    await expect(claim()).rejects.toThrow("FORMATION_SOURCE_UNAVAILABLE");
    reply = { status: 200, body: { configured: false } };
    await expect(claim()).rejects.toThrow("FORMATION_SOURCE_NOT_CONFIGURED");
    reply = { status: 200, body: { configured: true, grants: [{ ...purchased, completed: true }] } };
    await expect(claim()).rejects.toThrow("INVALID_FORMATION_SOURCE");
    expect(await read()).toEqual(warehouse);
    expect(await receipts()).toEqual([]);

    // The supplied achievement is an already-owned legacy entitlement.
    // No deferred formation is created by this contract test.
    reply = { status: 200, body: { configured: true, grants: [{ ...legacy, completed: true }] } };
    const accepted = await claim();
    expect(accepted.cost).toBe(0);
    expect(accepted.state.formations).toEqual([legacy, purchased]);
    expect(accepted.state.activeFormation).toBe(purchased.id);
    expect(await claim()).toEqual(accepted);
    expect(calls).toBe(4);
    expect(await read()).toEqual(warehouse);
    expect(await receipts()).toEqual([{ transaction_state: "COMPLETED", wallet_amount: null }]);
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>(ok => server.close(() => ok()));
    await Promise.all([pool.end(), farmV2WalletJournalPool.end()]);
    vi.unstubAllEnvs();
  }
}, 30000);