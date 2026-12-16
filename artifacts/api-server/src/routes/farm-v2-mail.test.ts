import { describe, expect, it, vi } from "vitest";
import { mountFarmV2Mail, type MailDeps } from "./farm-v2-mail";

const actor = "11111111-1111-4111-8111-111111111111";
const letterId = "44444444-4444-4444-8444-444444444444";
const requestId = "22222222-2222-4222-8222-222222222222";

const stored = {
  id: letterId, kind: "chaos", title: "混沌種子", body: "本週配送",
  attachments: [{ item: "chaos-seed", quantity: 3 }],
  read: false, claimed: false, createdAt: "2026-12-15T00:00:00.000Z",
};

function harness(deps: Partial<MailDeps> = {}) {
  const routes: Record<string, (req: unknown, res: unknown) => Promise<void>> = {};
  const full: MailDeps = {
    enabled: () => true,
    list: async () => [stored],
    read: async () => "read",
    claim: async () => ({ status: "claimed", receipt: { letterId, items: [{ item: "chaos-seed", quantity: 3 }] } }),
    ...deps,
  };
  mountFarmV2Mail({
    get: (path: string, fn: never) => { routes[`GET ${path}`] = fn; },
    post: (path: string, fn: never) => { routes[`POST ${path}`] = fn; },
  } as never, full);
  return routes;
}

function res(locals: Record<string, unknown> = { authenticatedUserId: actor, authenticatedAppId: "qiankun-futian" }) {
  const out = { code: 200, body: undefined as unknown, headers: {} as Record<string, string> };
  const response = {
    locals,
    setHeader(key: string, value: string) { out.headers[key] = value; },
    status(code: number) { out.code = code; return { json(value: unknown) { out.body = value; } }; },
    json(value: unknown) { out.body = value; },
  };
  return { out, response };
}

describe("站內信 routes", () => {
  it("lists letters for the verified farm identity only", async () => {
    const routes = harness();
    const ok = res();
    await routes["GET /farm/v2/mail"]!({ method: "GET" }, ok.response);
    expect(ok.out.code).toBe(200);
    expect((ok.out.body as { letters: unknown[] }).letters).toHaveLength(1);

    const stranger = res({ authenticatedUserId: actor, authenticatedAppId: "other" });
    await routes["GET /farm/v2/mail"]!({ method: "GET" }, stranger.response);
    expect(stranger.out.code).toBe(403);
  });

  it("marks a letter read and reports a missing one", async () => {
    const routes = harness();
    const ok = res();
    await routes["POST /farm/v2/mail/:letterId/read"]!({ method: "POST", params: { letterId } }, ok.response);
    expect(ok.out.body).toEqual({ status: "read" });

    const missing = harness({ read: async () => "missing" });
    const gone = res();
    await missing["POST /farm/v2/mail/:letterId/read"]!({ method: "POST", params: { letterId } }, gone.response);
    expect(gone.out.code).toBe(404);

    const bad = res();
    await routes["POST /farm/v2/mail/:letterId/read"]!({ method: "POST", params: { letterId: "nope" } }, bad.response);
    expect(bad.out.code).toBe(400);
  });

  it("claims once and replays the stored receipt", async () => {
    const claim = vi.fn()
      .mockResolvedValueOnce({ status: "claimed", receipt: { letterId, items: [{ item: "chaos-seed", quantity: 3 }] } })
      .mockResolvedValueOnce({ status: "already_claimed", receipt: { letterId, items: [{ item: "chaos-seed", quantity: 3 }] } });
    const routes = harness({ claim });
    const first = res();
    await routes["POST /farm/v2/mail/:letterId/claim"]!({ method: "POST", params: { letterId }, body: { requestId } }, first.response);
    expect(first.out.code).toBe(200);
    expect(first.out.body).toMatchObject({ status: "claimed" });

    const replay = res();
    await routes["POST /farm/v2/mail/:letterId/claim"]!({ method: "POST", params: { letterId }, body: { requestId } }, replay.response);
    expect(replay.out.body).toMatchObject({ status: "already_claimed" });
    expect(claim).toHaveBeenCalledTimes(2);
  });

  it("refuses a claim without a request id", async () => {
    const routes = harness();
    const res1 = res();
    await routes["POST /farm/v2/mail/:letterId/claim"]!({ method: "POST", params: { letterId } }, res1.response);
    expect(res1.out.code).toBe(400);
    expect(res1.out.body).toEqual({ status: "invalid_request" });
  });

  it("turns a missing letter or warehouse refusal into a 404/409", async () => {
    const missing = harness({ claim: async () => ({ status: "missing" }) });
    const a = res();
    await missing["POST /farm/v2/mail/:letterId/claim"]!({ method: "POST", params: { letterId }, body: { requestId } }, a.response);
    expect(a.out.code).toBe(404);

    const refused = harness({ claim: async () => ({ status: "warehouse_unavailable" }) });
    const b = res();
    await refused["POST /farm/v2/mail/:letterId/claim"]!({ method: "POST", params: { letterId }, body: { requestId } }, b.response);
    expect(b.out.code).toBe(409);
    expect(b.out.body).toEqual({ status: "warehouse_unavailable" });
  });

  it("fails closed when the feature is off or the store breaks", async () => {
    const off = harness({ enabled: () => false });
    const a = res();
    await off["GET /farm/v2/mail"]!({ method: "GET" }, a.response);
    expect(a.out.code).toBe(503);

    const broken = harness({ list: async () => { throw new Error("boom"); } });
    const b = res();
    await broken["GET /farm/v2/mail"]!({ method: "GET" }, b.response);
    expect(b.out.code).toBe(503);
    expect(b.out.body).toEqual({ status: "unavailable" });
  });
});
