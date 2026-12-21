import { describe, expect, it, vi } from "vitest";
import { startOfFarmDay } from "../../artifacts/qiankun-farm/src/game/v2/timeRuntime";
import { friendBatchChildId } from "../../artifacts/api-server/src/lib/farm-v2-borrow-all";
import { stagedBatchMembershipGateway } from "./staged-batch-membership-gateway";

const actorId = "10000000-0000-4000-8000-000000000001";
const targetId = "10000000-0000-4000-8000-000000000002";
const parentId = "10000000-0000-4000-8000-000000000003";
const operationId = "10000000-0000-4000-8000-000000000004";
const targetOperationId = "10000000-0000-4000-8000-000000000005";
const now = Date.parse("2026-12-17T09:30:00+08:00");
const dayStart = startOfFarmDay(now);
const kind = "ASSIST";
const requestId = `farm-assist-all:${dayStart}:${friendBatchChildId(actorId, parentId, targetId, kind)}`;
const body = { targetId, parentId, operationId, targetOperationId, kind, requestId, dayStart };

const membership = { kind, parentId, dayStart, required: 30, held: true };
function fixture() {
  const authenticate = vi.fn(async () => ({ userId: actorId, appId: "qiankun-futian", trustedFarmService: true }));
  const beginHeld = vi.fn(async () => ({ operationId, targetOperationId, effectivePaidCrystals: 1, targetPaidCrystals: 2, membership, privateField: "omit" }));
  const route = stagedBatchMembershipGateway({ authenticate, beginHeld, now: () => now });
  const post = (value: unknown) => route(new Request("http://127.0.0.1/farm-v2/friend-batch-stage", { method: "POST", body: JSON.stringify(value) }));
  return { authenticate, beginHeld, post };
}

describe("unmounted Core friend batch begin gateway contract", () => {
  it("binds the authenticated Farm actor, parent, day and exact partner permits", async () => {
    const { post, beginHeld } = fixture();
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(beginHeld).toHaveBeenCalledExactlyOnceWith({ actorId, ...body });
    expect(await res.json()).toEqual({ operationId, targetOperationId, effectivePaidCrystals: 1, targetPaidCrystals: 2, membership });
  });
  it("rejects other apps, caller claims and stale farm day before acquiring a permit", async () => {
    const { post, beginHeld, authenticate } = fixture();
    authenticate.mockResolvedValueOnce({ userId: actorId, appId: "other", trustedFarmService: true });
    expect((await post(body)).status).toBe(403);
    authenticate.mockResolvedValueOnce({ userId: actorId, appId: "qiankun-futian", trustedFarmService: false });
    expect((await post(body)).status).toBe(403);
    expect((await post({ ...body, actorId })).status).toBe(400);
    expect((await post({ ...body, memberCount: 100 })).status).toBe(400);
    expect((await post({ ...body, kind: "BORROW" })).status).toBe(400);
    const old = dayStart - 86400000;
    const oldKey = `farm-assist-all:${old}:${friendBatchChildId(actorId, parentId, targetId, kind)}`;
    expect((await post({ ...body, dayStart: old, requestId: oldKey })).status).toBe(409);
    expect(beginHeld).not.toHaveBeenCalled();
  });
  it("reports authoritative under-threshold refusal without converting it to a grant", async () => {
    const { post, beginHeld } = fixture();
    beginHeld.mockRejectedValueOnce(new Error("FRIEND_BATCH_LOCKED"));
    const res = await post(body);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "FRIEND_BATCH_LOCKED" });
    expect(beginHeld).toHaveBeenCalledOnce();
  });
  it("does not acknowledge a failed transport or mismatched durable permit", async () => {
    const { post, beginHeld } = fixture();
    beginHeld.mockRejectedValueOnce(new Error("unknown after commit"));
    expect((await post(body)).status).toBe(503);
    beginHeld.mockResolvedValueOnce({ operationId, targetOperationId: operationId, effectivePaidCrystals: 0, targetPaidCrystals: 0, membership, privateField: "omit" });
    expect((await post(body)).status).toBe(503);
    // An ordinary pair acknowledgement has matching permit IDs, but no held witness.
    beginHeld.mockResolvedValueOnce({ operationId, targetOperationId, effectivePaidCrystals: 0,
      targetPaidCrystals: 0, privateField: "omit" } as never);
    expect((await post(body)).status).toBe(503);
    expect(beginHeld).toHaveBeenCalledTimes(3);
  });
});