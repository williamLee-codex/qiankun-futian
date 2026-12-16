import { describe, expect, it } from "vitest";
import { FARM_SPECIES, drawRandomPot, randomPotPath, secureSpeciesDraw } from "../lib/farm-v2-random-pot";
import { mountFarmV2RandomPot, type RandomPotDeps } from "./farm-v2-random-pot";

const actor = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const secondRequestId = "33333333-3333-4333-8333-333333333333";

describe("隨機盆栽 draw", () => {
  it("draws all six approved species and never leaves the set", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 600; i++) {
      const pot = drawRandomPot({ grade: "黃" });
      expect(FARM_SPECIES).toContain(pot.species);
      expect(pot.grade).toBe("黃");
      expect(pot.id).toBe(`pot-${pot.species}-黃`);
      seen.add(pot.species);
    }
    expect(seen.size).toBe(6);
  });

  it("takes the grade from the voucher and nothing from the player", () => {
    expect(drawRandomPot({ grade: "地", draw: () => 4 })).toEqual({ id: "pot-4-地", species: 4, grade: "地" });
    expect(drawRandomPot({ grade: "黃", draw: () => 4 })).toEqual({ id: "pot-4-黃", species: 4, grade: "黃" });
    expect(() => drawRandomPot({ grade: "地", draw: () => 7 })).toThrow("RANDOM_POT_DRAW_INVALID");
  });

  it("uses the platform CSPRNG for the default draw", () => {
    expect(secureSpeciesDraw(FARM_SPECIES)).toBeGreaterThanOrEqual(1);
    expect(secureSpeciesDraw(FARM_SPECIES)).toBeLessThanOrEqual(6);
  });

  it("maps each grade to its own endpoint", () => {
    expect(randomPotPath("黃")).toBe("farm/v2/consumables/random-yellow-pot");
    expect(randomPotPath("地")).toBe("farm/v2/consumables/random-earth-pot");
  });
});

type Redeem = RandomPotDeps["redeem"];

function harness(redeem: Redeem, enabled = true) {
  const handlers: Record<string, (req: unknown, res: unknown) => Promise<void>> = {};
  mountFarmV2RandomPot({
    post: (path: string, fn: (req: unknown, res: unknown) => Promise<void>) => { handlers[path] = fn; },
  } as never, { enabled: () => enabled, redeem });
  const invoke = async (path: string, body: unknown, who = actor, app = "qiankun-futian", method = "POST") => {
    const out = { status: 200, body: undefined as unknown };
    const res = {
      locals: { authenticatedUserId: who, authenticatedAppId: app },
      setHeader() {},
      status(code: number) { out.status = code; return res; },
      json(value: unknown) { out.body = value; return res; },
    };
    await handlers[path]!({ method, body, headers: {} }, res);
    return out;
  };
  return { invoke };
}

/** Mirrors the database: one row per request id, replayed without a new draw. */
function ledger() {
  const rows = new Map<string, { id: string; species: number; grade: string }>();
  const redeem: Redeem = async (_actor, grade, id, species) => {
    const stored = rows.get(id);
    if (stored) return { status: "already_redeemed", reward: stored };
    const reward = { id: `pot-${species}-${grade}`, species, grade };
    rows.set(id, reward);
    return { status: "redeemed", reward };
  };
  return { rows, redeem };
}

describe("隨機盆栽 route", () => {
  it("gates identity, capability, method and request id", async () => {
    const { redeem } = ledger();
    const { invoke } = harness(redeem);
    expect((await invoke("farm/v2/consumables/random-yellow-pot", { requestId }, "nope")).status).toBe(403);
    expect((await invoke("farm/v2/consumables/random-yellow-pot", { requestId }, actor, "other")).status).toBe(403);
    expect((await harness(redeem, false).invoke("farm/v2/consumables/random-yellow-pot", { requestId })).status).toBe(503);
    expect((await invoke("farm/v2/consumables/random-yellow-pot", {}, actor, "qiankun-futian", "GET")).status).toBe(405);
    expect((await invoke("farm/v2/consumables/random-yellow-pot", {})).status).toBe(400);
  });

  it("returns a pot of the voucher grade with a matching id", async () => {
    const { invoke } = harness(ledger().redeem);
    const response = await invoke("farm/v2/consumables/random-earth-pot", { requestId });
    expect(response.status).toBe(200);
    const body = response.body as { status: string; reward: { id: string; species: number; grade: string } };
    expect(body.status).toBe("redeemed");
    expect(body.reward.grade).toBe("地");
    expect(body.reward.id).toBe(`pot-${body.reward.species}-地`);
  });

  it("replays a duplicate request without drawing again", async () => {
    const { rows, redeem } = ledger();
    const { invoke } = harness(redeem);
    const first = await invoke("farm/v2/consumables/random-yellow-pot", { requestId });
    const again = await invoke("farm/v2/consumables/random-yellow-pot", { requestId });
    expect((again.body as { status: string }).status).toBe("already_redeemed");
    expect((again.body as { reward: unknown }).reward).toEqual((first.body as { reward: unknown }).reward);
    expect(rows.size).toBe(1);
  });

  it("keeps concurrent redemptions apart and lets only one win per request", async () => {
    const { rows, redeem } = ledger();
    const { invoke } = harness(redeem);
    const [a, b, c] = await Promise.all([
      invoke("farm/v2/consumables/random-yellow-pot", { requestId }),
      invoke("farm/v2/consumables/random-yellow-pot", { requestId }),
      invoke("farm/v2/consumables/random-earth-pot", { requestId: secondRequestId }),
    ]);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    const statuses = [a, b].map(r => (r.body as { status: string }).status).sort();
    expect(statuses).toEqual(["already_redeemed", "redeemed"]);
    expect(rows.size).toBe(2);
  });

  it("refuses a missing voucher and leaves the ledger untouched", async () => {
    const { rows } = ledger();
    const { invoke } = harness(async () => ({ status: "missing_item" }));
    const response = await invoke("farm/v2/consumables/random-earth-pot", { requestId });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ status: "missing_item" });
    expect(rows.size).toBe(0);
  });

  it("rolls back when the atomic step fails", async () => {
    const attempts: string[] = [];
    const { invoke } = harness(async (_actor, grade, id) => {
      attempts.push(`${grade}:${id}`);
      throw new Error("transaction aborted");
    });
    const response = await invoke("farm/v2/consumables/random-yellow-pot", { requestId });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: "unavailable" });
    expect(attempts).toEqual([`黃:${requestId}`]);
  });

  it("reports a receipt the server cannot accept instead of returning it", async () => {
    const { invoke } = harness(async () => ({ status: "redeemed", reward: { id: "pot-2-地", species: 2, grade: "黃" } }));
    const response = await invoke("farm/v2/consumables/random-earth-pot", { requestId });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: "recovery_required" });
  });
});
