import { describe, expect, it } from "vitest";
import { mountFarmV2Merit, type MeritRouteDeps } from "./farm-v2-merit";

const actor = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const at = Date.UTC(2026, 11, 16, 3);

function harness(overrides: Omit<Partial<MeritRouteDeps>, "wallet"> & { wallet?: number | MeritRouteDeps["wallet"] } = {}) {
  let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined;
  const calls: string[] = [];
  const { wallet, ...rest } = overrides;
  const deps: MeritRouteDeps = {
    enabled: () => true,
    now: () => at,
    wallet: typeof wallet === "function" ? wallet : async () => { calls.push("wallet"); return wallet ?? 1000; },
    donations: async () => { calls.push("donations"); return []; },
    mountains: async () => { calls.push("mountains"); return []; },
    ownership: async () => ({ medals: [], furnishings: [] }),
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

  it("reports only persisted rewards from the authenticated actor", async () => {
    const ownership = async (id: string) => {
      expect(id).toBe(actor);
      return { medals: [1], furnishings: [] };
    };
    const { invoke } = harness({ ownership });
    expect((await invoke("GET")).body).toMatchObject({ medals: [1], furnishings: [] });
    expect((await invoke("POST", { kind: "meritState" })).body).toMatchObject({ medals: [1], furnishings: [] });
  });

  it("returns the ledger state and a donation quote", async () => {
    const state = await harness().invoke("GET");
    expect(state.body).toMatchObject({ merit: "0", realm: 1, monthCoins: "0" });
    const quote = await harness({ wallet: 800 }).invoke("POST", { kind: "quoteMeritDonation", amount: 500 });
    expect(quote.body).toMatchObject({ amount: 500, wallet: 800, remaining: 300, eligible: true, gain: "500" });
  });

  it("fails closed before any legacy debit or planting when the atomic provider is absent", async () => {
    const { invoke, calls } = harness({ wallet: 1000 });
    for (const command of [
      { kind: "donateMerit", amount: 500, requestId },
      { kind: "plantMountain", species: 3, requestId },
    ]) {
      const result = await invoke("POST", command);
      expect(result.status).toBe(503);
      expect(result.body).toEqual({ error: "MERIT_TRANSACTION_UNAVAILABLE" });
    }
    expect(calls).toEqual([]);
  });

  it("forwards authenticated mutations only to the atomic provider and returns its receipt", async () => {
    const receipt = { status: "committed", meritGain: 500, newRealms: [1, 2] };
    const { invoke, calls } = harness({
      wallet: async () => { throw new Error("UNEXPECTED_QUOTE_LOOKUP"); },
      commitMerit: async (userId, cmd) => {
        expect(userId).toBe(actor);
        expect(cmd).toEqual({ kind: "donateMerit", amount: 500, requestId });
        return receipt;
      },
    });
    expect(await invoke("POST", { kind: "donateMerit", amount: 500, requestId }))
      .toEqual({ status: 200, body: receipt });
    expect(calls).toEqual([]);
  });

  it("rejects a failure from the atomic provider without falling back to the old wallet path", async () => {
    const { invoke, calls } = harness({
      commitMerit: async () => { throw new Error("MERIT_WALLET_INSUFFICIENT"); },
    });
    expect(await invoke("POST", { kind: "donateMerit", amount: 500, requestId }))
      .toEqual({ status: 409, body: { error: "MERIT_WALLET_INSUFFICIENT" } });
    expect(calls).toEqual([]);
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
