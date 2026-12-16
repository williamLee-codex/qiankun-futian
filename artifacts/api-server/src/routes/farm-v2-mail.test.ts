import { describe, expect, it, vi } from "vitest";
import { mountFarmV2Mail, type MailDeps } from "./farm-v2-mail";

const actor = "11111111-1111-4111-8111-111111111111";
const messageId = "44444444-4444-4444-8444-444444444444";
const attachmentId = "55555555-5555-4555-8555-555555555555";

const page = {
  pendingCount: 1,
  items: [{
    id: messageId, type: "cycle_reward", subject: "混沌種子",
    createdAt: "2026-12-15T00:00:00Z", readAt: null,
    attachments: [{
      id: attachmentId, assetKey: "farm_v2.chaos_seed", quantity: 3,
      name: "混沌種子", iconPath: "/farm-v2/images/farm/items/seeds/seed-6.png", claimedAt: null,
    }],
  }],
  nextCursor: null,
};

function harness(deps: Partial<MailDeps> = {}) {
  const routes: Record<string, (req: unknown, res: unknown) => Promise<void>> = {};
  const full: MailDeps = {
    enabled: () => true,
    read: async () => page,
    action: async () => ({ status: "claimed", pendingCount: 0, claimed: 1, failed: 0 }),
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
  it("serves the platform inbox to the verified farm identity only", async () => {
    const routes = harness();
    const ok = res();
    await routes["GET /farm/v2/mail"]!({ method: "GET", query: {} }, ok.response);
    expect(ok.out.code).toBe(200);
    expect((ok.out.body as { pendingCount: number }).pendingCount).toBe(1);

    const stranger = res({ authenticatedUserId: actor, authenticatedAppId: "other" });
    await routes["GET /farm/v2/mail"]!({ method: "GET", query: {} }, stranger.response);
    expect(stranger.out.code).toBe(403);
  });

  it("passes the view and cursor through and rejects a bad view", async () => {
    const read = vi.fn().mockResolvedValue(page);
    const routes = harness({ read });
    const ok = res();
    await routes["GET /farm/v2/mail"]!({ method: "GET", query: { view: "unclaimed", before: "cur" } }, ok.response);
    expect(read).toHaveBeenCalledWith(actor, "unclaimed", "cur");
    const bad = res();
    await routes["GET /farm/v2/mail"]!({ method: "GET", query: { view: "everything" } }, bad.response);
    expect(bad.out.code).toBe(400);
  });

  it("fetches one message with its body", async () => {
    const read = vi.fn().mockResolvedValue({ item: { ...page.items[0], body: "本週配送三顆。" } });
    const routes = harness({ read });
    const ok = res();
    await routes["GET /farm/v2/mail"]!({ method: "GET", query: { id: messageId } }, ok.response);
    expect(read).toHaveBeenCalledWith(actor, "all", null, messageId);
    expect((ok.out.body as { item: { body: string } }).item.body).toBe("本週配送三顆。");
  });

  it("reads and claims through the inbox action", async () => {
    const action = vi.fn()
      .mockResolvedValueOnce({ status: "read", pendingCount: 0, claimed: 0, failed: 0 })
      .mockResolvedValueOnce({ status: "claimed", pendingCount: 0, claimed: 1, failed: 0 })
      .mockResolvedValueOnce({ status: "claim_not_required", pendingCount: 0, claimed: 0, failed: 0 });
    const routes = harness({ action });
    const read = res();
    await routes["POST /farm/v2/mail/:messageId/read"]!({ method: "POST", params: { messageId } }, read.response);
    expect(read.out.body).toMatchObject({ status: "read" });
    const claim = res();
    await routes["POST /farm/v2/mail/:messageId/claim"]!({ method: "POST", params: { messageId } }, claim.response);
    expect(claim.out.body).toMatchObject({ status: "claimed", claimed: 1 });
    const replay = res();
    await routes["POST /farm/v2/mail/:messageId/claim"]!({ method: "POST", params: { messageId } }, replay.response);
    expect(replay.out.code).toBe(200);
    expect(replay.out.body).toMatchObject({ status: "claim_not_required" });
    expect(action).toHaveBeenNthCalledWith(1, actor, "read", messageId);
  });

  it("maps a missing message and an unavailable inbox", async () => {
    const missing = harness({ action: async () => ({ status: "not_found" }) });
    const gone = res();
    await missing["POST /farm/v2/mail/:messageId/claim"]!({ method: "POST", params: { messageId } }, gone.response);
    expect(gone.out.code).toBe(404);

    const off = harness({ read: async () => ({ status: "inbox_unavailable" }) });
    const down = res();
    await off["GET /farm/v2/mail"]!({ method: "GET", query: {} }, down.response);
    expect(down.out.code).toBe(503);
    expect(down.out.body).toEqual({ status: "inbox_unavailable" });

    const bad = res();
    await harness()["POST /farm/v2/mail/:messageId/claim"]!({ method: "POST", params: { messageId: "nope" } }, bad.response);
    expect(bad.out.code).toBe(400);
  });

  it("fails closed when the feature is off", async () => {
    const routes = harness({ enabled: () => false });
    const off = res();
    await routes["GET /farm/v2/mail"]!({ method: "GET", query: {} }, off.response);
    expect(off.out.code).toBe(503);
  });
});
