import { describe, expect, it } from "vitest";
import { drawRandomPot, randomPotPath } from "../lib/farm-v2-random-pot";
import { mountFarmV2RandomPot, type RandomPotDeps } from "./farm-v2-random-pot";

const actor = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";

describe("隨機盆栽 draw", () => {
  it("keeps the grade from the voucher and the species inside the six approved ones", () => {
    for (const grade of ["黃", "地"] as const) {
      for (let i = 0; i < 40; i++) {
        const pot = drawRandomPot({ userId: actor, requestId: `${i}`.padStart(8, "0") + "-1111-4111-8111-111111111111", grade });
        expect(pot.grade).toBe(grade);
        expect([1, 2, 3, 4, 5, 6]).toContain(pot.species);
        expect(pot.id).toBe(`pot-${pot.species}-${grade}`);
      }
    }
  });

  it("is deterministic per request and independent of the client", () => {
    const first = drawRandomPot({ userId: actor, requestId, grade: "地" });
    expect(drawRandomPot({ userId: actor, requestId, grade: "地" })).toEqual(first);
    expect(drawRandomPot({ userId: actor, requestId, grade: "黃" }).grade).toBe("黃");
  });

  it("maps each grade to its own endpoint", () => {
    expect(randomPotPath("黃")).toBe("farm/v2/consumables/random-yellow-pot");
    expect(randomPotPath("地")).toBe("farm/v2/consumables/random-earth-pot");
  });
});

function harness(redeem: RandomPotDeps["redeem"], enabled = true) {
  const handlers: Record<string, (req: unknown, res: unknown) => Promise<void>> = {};
  mountFarmV2RandomPot({
    post: (path: string, fn: (req: unknown, res: unknown) => Promise<void>) => { handlers[path] = fn; },
  } as never, { enabled: () => enabled, redeem });
  const invoke = async (path: string, body: unknown, who = actor, app = "qiankun-futian", method = "POST") => {
    const out = { status: 200, body: undefined as unknown, headers: {} as Record<string, string> };
    const res = {
      locals: { authenticatedUserId: who, authenticatedAppId: app },
      setHeader: (k: string, v: string) => { out.headers[k] = v; },
      status(code: number) { out.status = code; return res; },
      json(value: unknown) { out.body = value; return res; },
    };
    await handlers[path]!({ method, body, headers: {} }, res);
    return out;
  };
  return { invoke };
}

describe("隨機盆栽 route", () => {
  const reward = drawRandomPot({ userId: actor, requestId, grade: "黃" });

  it("gates identity, capability, method and request id", async () => {
    const { invoke } = harness(async () => ({ status: "redeemed", reward }));
    expect((await invoke("farm/v2/consumables/random-yellow-pot", { requestId }, "nope")).status).toBe(403);
    expect((await invoke("farm/v2/consumables/random-yellow-pot", { requestId }, actor, "other")).status).toBe(403);
    expect((await harness(async () => ({ status: "redeemed", reward }), false)
      .invoke("farm/v2/consumables/random-yellow-pot", { requestId })).status).toBe(503);
    expect((await invoke("farm/v2/consumables/random-yellow-pot", {}, actor, "qiankun-futian", "GET")).status).toBe(405);
    expect((await invoke("farm/v2/consumables/random-yellow-pot", {})).status).toBe(400);
  });

  it("returns the redeemed pot and refuses a receipt the server did not draw", async () => {
    const ok = harness(async () => ({ status: "redeemed", reward }));
    expect((await ok.invoke("farm/v2/consumables/random-yellow-pot", { requestId })).body).toEqual({ status: "redeemed", reward });
    const tampered = harness(async () => ({ status: "redeemed", reward: { ...reward, species: reward.species === 1 ? 2 : 1 } }));
    const response = await tampered.invoke("farm/v2/consumables/random-yellow-pot", { requestId });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: "recovery_required" });
  });

  it("reports a missing voucher and a broken ledger honestly", async () => {
    const missing = harness(async () => ({ status: "missing_item" }));
    expect((await missing.invoke("farm/v2/consumables/random-earth-pot", { requestId })).status).toBe(409);
    const broken = harness(async () => { throw new Error("down"); });
    expect((await broken.invoke("farm/v2/consumables/random-earth-pot", { requestId })).status).toBe(503);
  });
});
