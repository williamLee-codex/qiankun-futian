import { describe, expect, it } from "vitest";
import { mountFarmTerraceTreasureDisplay } from "./farm-v2-terrace-treasure-display";

const actor = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";

function harness(options: { enabled?: boolean; actor?: string; app?: string; result?: unknown; fail?: Error } = {}) {
  let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined;
  mountFarmTerraceTreasureDisplay({ all: (_p: string, fn: typeof handler) => { handler = fn; } } as never, {
    enabled: () => options.enabled ?? true,
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (options.fail) throw options.fail;
      return { rows: [{ result: options.result ?? { status: "ok" } }] };
    },
  });
  const calls: { sql: string; values: unknown[] }[] = [];
  const invoke = async (method: string, body?: unknown, query?: Record<string, string>) => {
    const out = { status: 200, body: undefined as unknown, headers: {} as Record<string, string> };
    const res = {
      locals: { authenticatedUserId: options.actor ?? actor, authenticatedAppId: options.app ?? "qiankun-futian" },
      setHeader: (k: string, v: string) => { out.headers[k] = v; },
      status(code: number) { out.status = code; return res; },
      json(value: unknown) { out.body = value; return res; },
    };
    await handler!({ method, body, query: query ?? {} }, res);
    return out;
  };
  return { invoke, calls };
}

describe("仙緣珍藏 route", () => {
  it("gates identity, capability, method and input", async () => {
    expect((await harness({ actor: "nope" }).invoke("GET")).status).toBe(403);
    expect((await harness({ app: "other" }).invoke("GET")).status).toBe(403);
    expect((await harness({ enabled: false }).invoke("GET")).body).toEqual({ error: "TERRACE_TREASURE_CLOSED" });
    expect((await harness().invoke("PUT")).status).toBe(405);
    expect((await harness().invoke("POST", { slot: 1, piece: "01" })).status).toBe(400);
    expect((await harness().invoke("POST", { slot: 5, piece: "01", requestId })).status).toBe(400);
    expect((await harness().invoke("POST", { slot: 1, piece: "99", requestId })).status).toBe(400);
  });

  it("reads the snapshot and posts the edit for the authenticated actor", async () => {
    const read = harness({ result: { status: "ok", slots: ["01", null, null] } });
    expect((await read.invoke("GET", undefined, { path: "farm/v2/terrace/treasure-display", userId: requestId })).body).toEqual({ status: "ok", slots: ["01", null, null] });
    expect(read.calls[0]).toMatchObject({ values: [actor] });
    const write = harness({ result: { status: "edited" } });
    expect((await write.invoke("POST", { slot: 2, piece: "03", requestId }, { path: "farm/v2/terrace/treasure-display", userId: requestId, slot: "4" })).body).toEqual({ status: "edited" });
    expect(write.calls[0]).toMatchObject({ values: [actor, requestId, 2, "03"] });
    const clear = harness({ result: { status: "edited" } });
    await clear.invoke("POST", { slot: 2, piece: null, requestId });
    expect(clear.calls[0]).toMatchObject({ values: [actor, requestId, 2, null] });
  });

  it("maps a display window refusal and replay conflict without treating either as success", async () => {
    for (const code of ["FARM_TREASURE_LOCKED", "FARM_TREASURE_REQUEST_CONFLICT", "FARM_TREASURE_UNCHANGED"]) {
      const route = harness({ fail: new Error(code) });
      const out = await route.invoke("POST", { slot: 1, piece: "01", requestId });
      expect(out.status).toBe(409);
      expect(out.body).toEqual({ error: code });
    }
  });

  it("maps refusals to 409 and unknown failures to 503", async () => {
    const refused = harness({ fail: new Error("FARM_TREASURE_NOT_OWNED") });
    const response = await refused.invoke("POST", { slot: 1, piece: "02", requestId });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "FARM_TREASURE_NOT_OWNED" });
    expect((await harness({ fail: new Error("boom") }).invoke("GET")).status).toBe(503);
  });
});
