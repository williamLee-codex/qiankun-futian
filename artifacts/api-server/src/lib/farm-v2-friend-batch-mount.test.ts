import { describe, expect, it, vi } from "vitest";
import { createFriendBatchMountDeps, describeFriendBatchMount } from "./farm-v2-friend-batch-mount";

const full = {
  readAttestedIdentityPin: async () => null,
  verifySignedCandidateInvocation: async () => null,
  openBoundJournal: async () => null,
};
const flags = { FARM_V2_FRIEND_PLAYER_CANDIDATE_V1: "1", FARM_V2_FRIEND_BATCH_MOUNT: "1", FARM_V2_FRIEND_CANDIDATE_ORIGIN: "https://fixed664-qa.vercel.app" };

describe("仙緣閣 batch mount", () => {
  it("stays closed while any Core adapter is missing", async () => {
    for (const key of Object.keys(full) as (keyof typeof full)[]) {
      const adapters = { ...full, [key]: undefined };
      const deps = createFriendBatchMountDeps({ adapters, env: flags, compose: () => vi.fn() });
      expect(deps.ready()).toBe(false);
      expect((await deps.batch(new Request("https://x/api"), { mode: "start", requestId: "r", kind: "BORROW" })).status).toBe(404);
      expect(describeFriendBatchMount(adapters, flags).missingAdapters).toEqual([key]);
    }
  });

  it("stays closed when either flag is off", async () => {
    const compose = vi.fn();
    for (const env of [{ FARM_V2_FRIEND_BATCH_MOUNT: "1" }, { FARM_V2_FRIEND_PLAYER_CANDIDATE_V1: "1" }]) {
      const deps = createFriendBatchMountDeps({ adapters: full, env, compose });
      expect(deps.ready()).toBe(false);
      expect((await deps.batch(new Request("https://x/api"), { mode: "receipt", requestId: "r", kind: "ASSIST" })).status).toBe(404);
    }
    expect(compose).not.toHaveBeenCalled();
  });

  it("delegates to the existing composition only when everything is present", async () => {
    const handler = vi.fn(async () => Response.json({ status: "complete" }));
    const deps = createFriendBatchMountDeps({ adapters: full, env: flags, compose: () => handler });
    expect(deps.ready()).toBe(true);
    expect(deps.origin()).toBe("https://fixed664-qa.vercel.app");
    const res = await deps.batch(new Request("https://x/api"), { mode: "start", requestId: "r", kind: "BORROW" });
    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("never trusts a request-supplied origin", () => {
    const deps = createFriendBatchMountDeps({ adapters: full, env: { ...flags, FARM_V2_FRIEND_CANDIDATE_ORIGIN: undefined }, compose: () => vi.fn() });
    expect(deps.origin()).toBe("");
  });
});
