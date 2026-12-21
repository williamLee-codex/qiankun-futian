import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createFarmTerraceAutoSweep, TERRACE_AUTO_SWEEP_SQL } from "./farm-v2-terrace-auto-sweep";

const live = { FARM_V2_TERRACE_AUTO_HUNT_ENABLED: "1", FARM_V2_TERRACE_AUTO_SWEEP_ENABLED: "1", CRON_SECRET: "test-only" };
async function invoke(run: () => Promise<unknown>, opts: { env?: typeof live; auth?: string; method?: string; query?: object; body?: object } = {}) {
  const out: { code?: number; body?: unknown; cache?: string } = {};
  const res = {
    setHeader(_key: string, val: string) { out.cache = val; },
    status(code: number) { out.code = code; return res; },
    json(body: unknown) { out.body = body; },
  };
  const req = { method: opts.method ?? "GET", header: () => opts.auth ?? "Bearer test-only", query: opts.query ?? {}, body: opts.body };
  const handler = createFarmTerraceAutoSweep(run, opts.env ?? live) as unknown as (q: unknown, r: unknown) => Promise<void>;
  await handler(req, res);
  return out;
}

describe("guarded auto hunt cron transport", () => {
  it.each(["FARM_V2_TERRACE_AUTO_HUNT_ENABLED", "FARM_V2_TERRACE_AUTO_SWEEP_ENABLED"] as const)("does not open when %s is off", async off => {
    const run = vi.fn();
    expect((await invoke(run, { env: { ...live, [off]: "" } })).code).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });
  it("does not execute without the configured bearer", async () => {
    const run = vi.fn();
    expect((await invoke(run, { auth: "Bearer wrong" })).code).toBe(403);
    expect((await invoke(run, { env: { ...live, CRON_SECRET: "" } })).code).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });
  it.each([{ method: "HEAD" }, { query: { plan: "external" } }, { body: { player: "external" } }])
  ("rejects parameters and implicit HEAD", async opts => {
    const run = vi.fn();
    expect((await invoke(run, opts)).code).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });
  it("calls one argument-free authority and emits only aggregate fields", async () => {
    const run = vi.fn(async () => ({ status: "ok", ran: 2, skipped: 1, internal: "omit" }));
    expect(await invoke(run)).toEqual({ code: 200, body: { status: "ok", ran: 2, skipped: 1 }, cache: "no-store" });
    expect(run.mock.calls).toEqual([[]]);
    expect(TERRACE_AUTO_SWEEP_SQL).toBe("select farm_v2_terrace.run_due_auto_hunts_v1() as result");
  });
  it("keeps no-op distinct and fails closed on missing or ambiguous authority", async () => {
    expect((await invoke(async () => ({ status: "not_due", ran: 0, skipped: 0 }))).body)
      .toEqual({ status: "not_due", ran: 0, skipped: 0 });
    expect((await invoke(async () => ({ status: "not_due", ran: 1, skipped: 0 }))).code).toBe(503);
    expect((await invoke(async () => { throw Error("missing SQL routine"); })).code).toBe(503);
  });
  it("mounts both Taipei windows in the existing Vercel scheduler", () => {
    const cfg = JSON.parse(readFileSync("deploy/farm-v2-api/vercel.json", "utf8"));
    const path = "/api/farm/v2/terrace/auto-hunt/sweep";
    expect(cfg.crons.filter((x: {path: string}) => x.path === path)).toEqual([
      { path, schedule: "0 0 * * 1" }, { path, schedule: "0 21 * * 1-6" },
    ]);
    const route = readFileSync("artifacts/api-server/src/routes/farm-v2.ts", "utf8");
    expect(route).toContain('router.get("/farm/v2/terrace/auto-hunt/sweep", createFarmTerraceAutoSweep');
  });
});
