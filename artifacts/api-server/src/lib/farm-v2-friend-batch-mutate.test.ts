import { describe, expect, it, vi } from "vitest";
import { createFarmBatchMutate } from "./farm-v2-friend-batch-mutate";

const child = { actorId: "a", targetId: "b", requestId: "r", kind: "BORROW" as const };

describe("仙緣閣 Farm-side child mutation", () => {
  it("maps the batch child onto the existing one-click mutation unchanged", async () => {
    const mutate = vi.fn(async () => ({ successful: true }));
    const loadRoster = vi.fn(async () => ({ friends: [] }));
    const run = createFarmBatchMutate({ mutate, loadRoster });
    expect(await run(child)).toEqual({ successful: true });
    expect(mutate).toHaveBeenCalledWith({ userId: "a", targetId: "b", requestId: "r", kind: "BORROW" }, loadRoster);
  });

  it("counts only an explicit success", async () => {
    for (const result of [null, undefined, {}, { successful: false }, { successful: "yes" }]) {
      const run = createFarmBatchMutate({ mutate: vi.fn(async () => result as never), loadRoster: vi.fn(async () => ({})) });
      expect(await run(child)).toEqual({ successful: false });
    }
  });

  it("propagates a thrown child so the batch can close the transaction", async () => {
    const run = createFarmBatchMutate({ mutate: vi.fn(async () => { throw new Error("MUTUAL_FRIEND_REQUIRED"); }), loadRoster: vi.fn(async () => ({})) });
    await expect(run(child)).rejects.toThrow("MUTUAL_FRIEND_REQUIRED");
  });

  it("passes the roster loader through so each child re-verifies authority", async () => {
    const loadRoster = vi.fn(async () => ({ verified: true }));
    const mutate = vi.fn(async (_input: unknown, roster: () => Promise<unknown>) => { await roster(); return { successful: true }; });
    await createFarmBatchMutate({ mutate, loadRoster })(child);
    expect(loadRoster).toHaveBeenCalledTimes(1);
  });
});
