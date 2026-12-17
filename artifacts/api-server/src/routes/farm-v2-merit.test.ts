import { describe, expect, it } from "vitest";
import { mountFarmV2Merit, type MeritRouteDeps } from "./farm-v2-merit";

const actor = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const at = Date.UTC(2026, 11, 16, 3);

function harness(overrides: Omit<Partial<MeritRouteDeps>, "wallet"> & { wallet?: number } = {}) {
  let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined;
  const calls: string[] = [];
  const { wallet, ...rest } = overrides;
  const deps: MeritRouteDeps = {
    enabled: () => true,
    now: () => at,
    wallet: async () => wallet ?? 1000,
    donations: async () => [],
    mountains: async () => [],
    debit: async (user, id, coins) => { calls.push(`debit:${user}:${id}:${coins}`); },
    recordDonation: async (user, entry) => { calls.push(`donation:${user}:${entry.coins}:${entry.month}`); },
    recordMountain: async (user, entry) => { calls.push(`mountain:${user}:${entry.species}`); },
    ...rest,
  };
  mountFarmV2Merit({ all: (_p: string, fn: typeof handler) => { handler = fn; } } as never, deps);
  const invoke = async (method: string, body?: unknown, query?: Record<string, string>, who = actor, app = "qiankun-futian") => {
    const out = { status: 200, body: undefined as unknown };
    const res = {
      locals: { authenticatedUserId: who, authenticatedAppId: app },
      setHeader() {},
      status(code: number) { out.status = code; return res; },
      json(value: unknown) { out.body = value; return res; },
    };
    await handler!({ method, body, query: query ?? {} }, res);
    return out;
  };
  return { invoke, calls };
}

describe("功德殿 route", () => {
  it("gates identity, capability and method", async () => {
    expect((await harness().invoke("GET", undefined, undefined, "nope")).status).toBe(403);
    expect((await harness().invoke("GET", undefined, undefined, actor, "other")).status).toBe(403);
    expect((await harness({ enabled: () => false }).invoke("GET")).body).toEqual({ error: "MERIT_CLOSED" });
    expect((await harness().invoke("PUT")).status).toBe(405);
    expect((await harness().invoke("GET", undefined, { x: "1" })).status).toBe(400);
  });

  it("returns the ledger state and a donation quote", async () => {
    const state = await harness().invoke("GET");
    expect(state.body).toMatchObject({ merit: "0", realm: 1, monthCoins: "0" });
    const quote = await harness({ wallet: 800 }).invoke("POST", { kind: "quoteMeritDonation", amount: 500 });
    expect(quote.body).toMatchObject({ amount: 500, wallet: 800, remaining: 300, eligible: true, gain: "500" });
  });

  it("debits then records a donation, sharing one request id for idempotency", async () => {
    const { invoke, calls } = harness({ wallet: 1000 });
    const response = await invoke("POST", { kind: "donateMerit", amount: 500, requestId });
    expect(response.status).toBe(200);
    expect(calls).toEqual([`debit:${actor}:${requestId}:500`, `donation:${actor}:500:2026-12-01`]);
    expect(response.body).toMatchObject({ status: "committed", meritGain: 500, newRealms: [1, 2] });
  });

  it("refuses a donation the wallet cannot cover without touching the ledger", async () => {
    const { invoke, calls } = harness({ wallet: 100 });
    const response = await invoke("POST", { kind: "donateMerit", amount: 500, requestId });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "MERIT_WALLET_INSUFFICIENT" });
    expect(calls).toEqual([]);
  });

  it("plants a mountain once and rejects a duplicate", async () => {
    const first = harness();
    expect((await first.invoke("POST", { kind: "plantMountain", species: 3, requestId })).body)
      .toMatchObject({ status: "committed", species: 3 });
    expect(first.calls).toEqual([`mountain:${actor}:3`]);
    const taken = harness({ mountains: async () => [{ species: 3, plantedAt: at }] });
    expect((await taken.invoke("POST", { kind: "plantMountain", species: 3, requestId })).status).toBe(409);
  });

  it("rejects malformed commands before reading the wallet", async () => {
    for (const body of [null, {}, { kind: "donateMerit", amount: 5 }, { kind: "donateMerit", amount: 5, requestId: "x" },
      { kind: "plantMountain", species: "3", requestId }, { kind: "unknown" }]) {
      const { invoke, calls } = harness();
      expect((await invoke("POST", body)).status).toBe(400);
      expect(calls).toEqual([]);
    }
  });
});
