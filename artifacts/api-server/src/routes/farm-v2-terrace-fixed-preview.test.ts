import express from "express";
import { once } from "node:events";
import { request } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { createFarmTerraceFixedPreviewRead } from "./farm-v2-terrace-fixed-preview";
import { fixed664ReadPoolConfig } from "../../../../lib/db/src/fixed664-preview-pool";

const actor = "27c600af-0d47-402f-bcb8-ad34679a2acc";
const binding = { host: "farm-v2-integration-release-fixed-example.vercel.app", buildSha: "1".repeat(40), branch: "qa/farm-fixed-terrain-preview" };
const env = {
  VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "fixed664-qa", VERCEL_URL: binding.host, VERCEL_GIT_COMMIT_SHA: binding.buildSha,
  VERCEL_GIT_COMMIT_REF: binding.branch, FARM_V2_TERRACE_FIXED_PREVIEW_ENABLED: "1",
};
const snapshot = {
  status: "ok", teamId: "00000000-0000-4000-8000-000000000201",
  week: "2026-12-14", layer: 1, cleared_layers: 0, buzhou_open: false,
  slots: Array.from({ length: 16 }, (_, slot) => ({
    slot, row: Math.floor(slot / 7), col: slot % 7, material: "soil", barrier: 120, cleared: false,
  })),
  layers: [{ layer: 1, remaining: 1920, cleared: false }],
  quota: { stamp_remaining: 3, assist_remaining: 0, remaining: 3 },
  marks: 0, breaks: 0, harmony: 0, gonggong: { barrier: 0, marks: 0 },
  effects: [], bag: {}, seats: [], events: [],
};
type Query = Parameters<typeof createFarmTerraceFixedPreviewRead>[1];
async function call(query: Query, options: { env?: NodeJS.ProcessEnv; actor?: string; host?: string; path?: string; injectedBody?: unknown; rawBody?: string; headers?: Record<string, string> } = {}) {
  const app = express();
  app.use(express.json(), express.urlencoded({ extended: true }));
  app.get("/", (req, res, next) => {
    if ("injectedBody" in options) req.body = options.injectedBody;
    res.locals.authenticatedUserId = options.actor ?? actor;
    res.locals.authenticatedAppId = "qiankun-futian";
    next();
  }, createFarmTerraceFixedPreviewRead(binding, query, { ...env, ...options.env }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const a = server.address();
    if (!a || typeof a === "string") throw new Error("TEST_SERVER_NOT_READY");
    return await new Promise<{ status: number | undefined; body: unknown; cache: string | undefined }>((resolve, reject) => {
      const req = request({ method: "GET", host: "127.0.0.1", port: a.port, path: "/" + (options.path ?? ""), headers: { host: options.host ?? binding.host, ...options.headers } }, (res) => {
        let raw = "";
        res.setEncoding("utf8").on("data", (chunk) => { raw += chunk; });
        res.on("end", () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(raw), cache: res.headers["cache-control"] }); }
          catch (err) { reject(err); }
        });
        res.on("error", reject);
      }).on("error", reject);
      req.end(options.rawBody);
    });
  } finally { server.closeAllConnections(); server.close(); }
}

describe("fixed 664 separate read-only Preview HTTP boundary", () => {
  it("rejects foreign environment, branch, host, old OH actor and caller team input", async () => {
    const db = vi.fn<Query>();
    expect((await call(db, { env: { VERCEL_ENV: "production" } })).status).toBe(404);
    expect((await call(db, { env: { VERCEL_TARGET_ENV: "preview" } })).status).toBe(404);
    expect((await call(db, { env: { VERCEL_TARGET_ENV: undefined } })).status).toBe(404);
    expect((await call(db, { env: { VERCEL_GIT_COMMIT_REF: "other" } })).status).toBe(404);
    expect((await call(db, { env: { VERCEL_GIT_COMMIT_SHA: "2".repeat(40) } })).status).toBe(404);
    expect((await call(db, { host: "other.vercel.app" })).status).toBe(404);
    expect((await call(db, { env: { FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED: "1" } })).status).toBe(404);
    expect((await call(db, { actor: "8d4355a2-dd91-4392-b1f8-12b9ec52d4fc" })).status).toBe(403);
    expect((await call(db, { path: "?team=untrusted" })).status).toBe(400);
    expect(db).not.toHaveBeenCalled();
  });
  it("accepts only empty platform placeholders on an empty GET", async () => {
    const db = vi.fn<Query>().mockResolvedValue({ rows: [] });
    for (const injectedBody of [undefined, "", {}, Object.create(null), Buffer.alloc(0)]) {
      expect((await call(db, { injectedBody })).status).toBe(503);
    }
    expect((await call(db, { injectedBody: {}, headers: { "content-length": "0" } })).status).toBe(503);
  });
  it("rejects all caller queries and framed GET bodies, even when parsed empty", async () => {
    const db = vi.fn<Query>();
    for (const path of ["?", "?&&", "?path=farm/v2/terrace/fixed-grid", "?team=untrusted"]) {
      expect((await call(db, { path })).status).toBe(400);
    }
    expect((await call(db, { rawBody: "{}", headers: { "content-type": "application/json", "content-length": "2" } })).status).toBe(400);
    expect((await call(db, { rawBody: "abc", headers: { "content-length": "3" } })).status).toBe(400);
    expect((await call(db, { headers: { "transfer-encoding": "chunked" } })).status).toBe(400);
    expect((await call(db, { injectedBody: { unexpected: true } })).status).toBe(400);
    expect(db).not.toHaveBeenCalled();
  });
  it("sends only pinned actor, audience and build; preserves exact wire shape", async () => {
    const db = vi.fn<Query>().mockResolvedValue({ rows: [{ result: snapshot }] });
    expect(await call(db)).toEqual({ status: 200, body: snapshot, cache: "private, no-store" });
    expect(db).toHaveBeenCalledWith(expect.stringContaining("read_bound_direct_grid_v1"), [actor, binding.host, binding.buildSha]);
  });
  it("fails closed when native data are absent or private fields appear", async () => {
    const db = vi.fn<Query>().mockResolvedValueOnce({ rows: [{ result: { status: "not_published" } }] })
      .mockResolvedValueOnce({ rows: [{ result: { ...snapshot, slots: [{ ...snapshot.slots[0], canHit: true }, ...snapshot.slots.slice(1)] } }] });
    expect((await call(db)).status).toBe(503);
    expect((await call(db)).status).toBe(503);
  });
});


it("allows only the isolated custom environment with an exact least-privilege pool", () => {
  const custom = { ...env, VERCEL_PROJECT_ID: "prj_yHLoOaazys2QKouxgRwWox4czYRy",
    VERCEL_GIT_COMMIT_REF: "xiaowei/farm-v2-oh-fixed664-native-read-preview-20261217",
    FARM_V2_FIXED664_READ_DATABASE_URL: "postgresql://farm_terrace_664_preview_20261217:synthetic-only@ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require" };
  expect(fixed664ReadPoolConfig(custom)).toMatchObject({max:1,ssl:{rejectUnauthorized:true},options:expect.stringContaining("default_transaction_read_only=on")});
  for(const target of [undefined, "preview", "production", "unrelated-qa"])
    expect(fixed664ReadPoolConfig({...custom,VERCEL_TARGET_ENV:target})).toBeNull();
});
