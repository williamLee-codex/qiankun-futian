import { describe, expect, it } from "vitest";
import { mountFarmTerraceFruitShop } from "./farm-v2-terrace-fruit-shop";

const actor = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";

function harness(options: { enabled?: boolean; actor?: string; app?: string; result?: unknown; fail?: Error } = {}) {
  let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined;
  const router = { all: (_path: string, fn: typeof handler) => { handler = fn; } } as never;
  const calls: { sql: string; values: unknown[] }[] = [];
  mountFarmTerraceFruitShop(router, {
    enabled: () => options.enabled ?? true,
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (options.fail) throw options.fail;
      return { rows: [{ result: options.result ?? { status: "ok" } }] };
    },
  });
  const invoke = async (method: string, body?: unknown, query?: Record<string, string>) => {
    const out = { status: 200, headers: {} as Record<string, string>, body: undefined as unknown };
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

describe("仙果寶閣 route", () => {
  it("refuses a caller without the Farm identity and marks the response private", async () => {
    const { invoke } = harness({ actor: "not-a-uuid" });
    const response = await invoke("GET");
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "TERRACE_FRUIT_FARM_IDENTITY_REQUIRED" });
    expect(response.headers["Cache-Control"]).toBe("private, no-store");
    const wrongApp = harness({ app: "imperial-compass" });
    expect((await wrongApp.invoke("GET")).status).toBe(403);
  });

  it("closes the shop while the capability flag is off", async () => {
    const { invoke, calls } = harness({ enabled: false });
    const response = await invoke("GET");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "TERRACE_FRUIT_CLOSED" });
    expect(calls).toHaveLength(0);
  });

  it("reads the view from the database for the authenticated actor", async () => {
    const { invoke, calls } = harness({ result: { balance: { zhuguo: 7, putiguo: 0, zaohuaguo: 0 } } });
    const response = await invoke("GET", undefined, { path: "farm/v2/terrace/fruit-shop", userId: requestId });
    expect(response.body).toEqual({ balance: { zhuguo: 7, putiguo: 0, zaohuaguo: 0 } });
    expect(calls[0]).toMatchObject({ values: [actor] });
    expect(calls[0]!.sql).toContain("farm_v2_terrace_fruit_shop_view");
  });

  it("orders through the database function with the client request id", async () => {
    const request = { sku: "double-harvest-talisman", quantity: 2, requestId };
    const { invoke, calls } = harness({ result: { status: "ordered", ...request } });
    const response = await invoke("POST", request, { path: "farm/v2/terrace/fruit-shop", userId: requestId, quantity:"99" });
    expect(response.body).toEqual({ status: "ordered", ...request });
    expect(calls[0]).toMatchObject({ values: [actor, requestId, "double-harvest-talisman", 2] });
    expect(calls[0]!.sql).toContain("farm_v2_terrace_fruit_shop_order");
  });

  it("does not report a successful exchange for an unbound or incomplete receipt", async () => {
    const request = { sku:"spirit-beast-food", quantity:1, requestId };
    for (const result of [{status:"ordered"},{status:"ordered",...request,quantity:2},
      {status:"ordered",...request,requestId:actor},{status:"ordered",...request,sku:"spirit-sand"}]) {
      const {invoke,calls}=harness({result});
      const response=await invoke("POST",request);
      expect(response.status).toBe(503);
      expect(response.body).toEqual({error:"FARM_FRUIT_UNAVAILABLE"});
      expect(calls).toHaveLength(1);
    }
    const guarded=harness();
    expect((await guarded.invoke("POST",{...request,actor:"x"},{path:"farm/v2/terrace/fruit-shop"})).status).toBe(400);
    expect(guarded.calls).toHaveLength(0);
  });

  it("rejects malformed bodies before any database call", async () => {
    for (const body of [null, {}, { sku: "double-harvest-talisman", quantity: 1 },
      { sku: "Double", quantity: 1, requestId }, { sku: "double-harvest-talisman", quantity: 0, requestId },
      { sku: "double-harvest-talisman", quantity: 1.5, requestId }, { sku: "double-harvest-talisman", quantity: 1, requestId: "x" }]) {
      const { invoke, calls } = harness();
      const response = await invoke("POST", body);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "FARM_FRUIT_INPUT" });
      expect(calls).toHaveLength(0);
    }
  });

  it("binds a chosen planter purchase to the precise ordered choices and delivered pots", async () => {
    const order = { sku: "select-heaven-planter", quantity: 2, requestId, selectedSpecies: [2, 6] };
    const pots = [{ id: actor, species: 2, grade: "天" }, { id: requestId, species: 6, grade: "天" }];
    const receipt = { status: "ordered", ...order, delivery: { pots } };
    const good = harness({ result: receipt });
    expect((await good.invoke("POST", order)).status).toBe(200);
    expect(good.calls[0]?.values).toEqual([actor, requestId, order.sku, 2, [2, 6]]);
    expect(good.calls[0]?.sql).toMatch(/\$5::int\[\]/);
    const malformed = harness();
    for (const input of [
      { sku: order.sku, quantity: 2, requestId }, { ...order, selectedSpecies: [2] },
      { ...order, selectedSpecies: [2, 7] }, { ...order, sku: "random-heaven-planter" },
      { ...order, selectedSpecies: [2, "6"] },
    ]) expect((await malformed.invoke("POST", input)).status).toBe(400);
    expect(malformed.calls).toHaveLength(0);
    for (const result of [{ ...receipt, selectedSpecies: [6, 2] },
      { ...receipt, delivery: { pots: [...pots].reverse() } },
      { ...receipt, delivery: { pots: [pots[0], { ...pots[1], id: actor }] } }]) {
      expect((await harness({ result }).invoke("POST", order)).status).toBe(503);
    }
  });

  it("maps the database refusals to their own status", async () => {
    const short = harness({ fail: new Error("FARM_FRUIT_BALANCE_INSUFFICIENT") });
    const response = await short.invoke("POST", { sku: "spirit-beast-food", quantity: 1, requestId });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "FARM_FRUIT_BALANCE_INSUFFICIENT" });
    const owned = harness({ fail: new Error("FARM_FRUIT_PIECE_OWNED") });
    const repeat = await owned.invoke("POST", { sku: "amethyst-tree", quantity: 1, requestId });
    expect(repeat.status).toBe(409);
    expect(repeat.body).toEqual({ error: "FARM_FRUIT_PIECE_OWNED" });
    const broken = harness({ fail: new Error("connection reset") });
    expect((await broken.invoke("GET")).status).toBe(503);
    expect((await broken.invoke("GET")).body).toEqual({ error: "FARM_FRUIT_UNAVAILABLE" });
  });

  it("refuses other methods and unauthorized JSON fields", async () => {
    const { invoke } = harness();
    expect((await invoke("PUT")).status).toBe(405);
    expect((await invoke("POST", { sku: "double-harvest-talisman", quantity: 1, requestId, userId: actor })).status).toBe(400);
  });
});
