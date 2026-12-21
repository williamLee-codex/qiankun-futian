import { describe, expect, it } from "vitest";
import { createFarmTerraceRandomMatch, type RandomMatchCommand } from "./farm-v2-terrace-random-match";

const actor = "11111111-2222-3333-4444-555555555555";
const week = "2026-12-14";

function call(body: unknown, opts: { header?: string; query?: Record<string, string>; actorId?: string | null; appId?: string } = {}) {
  const run = async (_c: RandomMatchCommand) => ({ status: "ok", seat: 7, notice: "已配對" });
  const seen: RandomMatchCommand[] = [];
  const handler = createFarmTerraceRandomMatch(() => true, async (c) => { seen.push(c); return run(c); });
  const out: { code: number; body: unknown } = { code: 200, body: undefined };
  const res: any = {
    locals: { authenticatedUserId: opts.actorId === undefined ? actor : opts.actorId, authenticatedAppId: opts.appId ?? "qiankun-futian" },
    setHeader() {}, status(code: number) { out.code = code; return res; }, json(b: unknown) { out.body = b; return res; },
  };
  const req = { method: "POST", body, query: opts.query ?? {}, header: (n: string) => (n === "x-request-id" ? opts.header : undefined) };
  const invoke = handler as unknown as (a: unknown, b: unknown, c: unknown) => Promise<void>;
  return invoke(req, res, () => {}).then(() => ({ ...out, seen }));
}

const valid = { requestId: "req-1", scope: { week } };

describe("隨機配隊路由", () => {
  it("pairs the launch identity and returns only the seat receipt", async () => {
    const r = await call(valid, { header: "req-1" });
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ status: "ok", seat: 7, notice: "已配對" });
    expect(r.seen[0]).toEqual({ actorId: actor, week, requestId: "req-1" });
  });

  it("refuses a caller without the Farm launch identity", async () => {
    for (const opts of [{ actorId: null }, { appId: "other-app" }, { actorId: "not-a-uuid" }]) {
      const r = await call(valid, { header: "req-1", ...opts });
      expect(r.code).toBe(403);
      expect(r.seen).toEqual([]);
    }
  });

  it("refuses a replayed or mismatched request id before the authority is touched", async () => {
    for (const opts of [{ header: "other" }, { header: "bad id" }, {}]) {
      const r = await call(valid, opts);
      expect(r.code).toBe(400);
      expect(r.seen).toEqual([]);
    }
    expect((await call({ requestId: "req-1", scope: { week: "2026-12-15" } }, { header: "req-1" })).code).toBe(400);
    expect((await call({ ...valid, extra: 1 }, { header: "req-1" })).code).toBe(400);
    expect((await call(valid, { header: "req-1", query: { seat: "1" } })).code).toBe(400);
  });

  it("reports an unconfirmed or failed authority as unavailable, never as a seat", async () => {
    const handler = createFarmTerraceRandomMatch(() => true, async () => { throw new Error("boom"); });
    const out: { code: number; body: unknown } = { code: 200, body: undefined };
    const res: any = {
      locals: { authenticatedUserId: actor, authenticatedAppId: "qiankun-futian" },
      setHeader() {}, status(c: number) { out.code = c; return res; }, json(b: unknown) { out.body = b; return res; },
    };
    await handler({ method: "POST", body: valid, query: {}, header: () => "req-1" } as never, res as never, (() => {}) as never);
    expect(out.code).toBe(503);
    expect(out.body).toEqual({ error: "FARM_TEAM_MATCH_UNAVAILABLE" });
  });

  it("passes the isolation guard through instead of inventing a seat", async () => {
    const handler = createFarmTerraceRandomMatch(() => true, async () => ({ status: "isolation_required", seat: null, notice: "需在隔離環境執行" }));
    const out: { code: number; body: unknown } = { code: 200, body: undefined };
    const res: any = {
      locals: { authenticatedUserId: actor, authenticatedAppId: "qiankun-futian" },
      setHeader() {}, status(c: number) { out.code = c; return res; }, json(b: unknown) { out.body = b; return res; },
    };
    await handler({ method: "POST", body: valid, query: {}, header: () => "req-1" } as never, res as never, (() => {}) as never);
    expect(out.body).toEqual({ status: "isolation_required", seat: null, notice: "需在隔離環境執行" });
  });
});
