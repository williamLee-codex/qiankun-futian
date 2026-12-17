import { startOfFarmDay } from "../../artifacts/qiankun-farm/src/game/v2/timeRuntime";
import { friendBatchChildId, type FriendBatchKind } from "../../artifacts/api-server/src/lib/farm-v2-borrow-all";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const keys = ["dayStart", "kind", "operationId", "parentId", "requestId", "targetId", "targetOperationId"];
type BatchBegin = {
  actorId: string; targetId: string; operationId: string; targetOperationId: string;
  requestId: string; kind: FriendBatchKind; parentId: string; dayStart: number;
};
type Dependencies = {
  authenticate(request: Request): Promise<{ userId: string; appId: string; trustedFarmService: boolean } | null>;
  now(): number;
  // Only the held-fence SQL begin_child transaction may implement this.
  // Ordinary friend operations and roster reads are not valid adapters.
  beginHeld(input: Readonly<BatchBegin>): Promise<unknown>;
};
function json(status: number, body: object) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Unmounted route contract fixture. No runtime privileges or End endpoint. */
export function stagedBatchMembershipGateway(deps: Dependencies) {
  return async (request: Request) => {
    if (request.method !== "POST") return json(405, { error: "FARM_BATCH_METHOD" });
    let identity: Awaited<ReturnType<Dependencies["authenticate"]>>;
    try { identity = await deps.authenticate(request); }
    catch { return json(503, { error: "FARM_BATCH_AUTHORITY_UNAVAILABLE" }); }
    if (!identity?.trustedFarmService || identity.appId !== "qiankun-futian" || !uuid.test(identity.userId)) {
      return json(403, { error: "FARM_BATCH_IDENTITY_REQUIRED" });
    }
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).sort().join() !== keys.join()) {
      return json(400, { error: "INVALID_FRIEND_REQUEST" });
    }
    const { targetId, operationId, targetOperationId, requestId, kind, parentId, dayStart } = body as Record<string, unknown>;
    if (typeof targetId !== "string" || !uuid.test(targetId) || targetId === identity.userId ||
        typeof operationId !== "string" || !uuid.test(operationId) ||
        typeof targetOperationId !== "string" || !uuid.test(targetOperationId) || operationId === targetOperationId ||
        typeof parentId !== "string" || !uuid.test(parentId) || (kind !== "ASSIST" && kind !== "BORROW") ||
        typeof dayStart !== "number" || !Number.isSafeInteger(dayStart) || dayStart < 0 ||
        requestId !== `farm-${kind.toLowerCase()}-all:${dayStart}:${friendBatchChildId(identity.userId, parentId, targetId, kind)}`) {
      return json(400, { error: "INVALID_FRIEND_REQUEST" });
    }
    const now = deps.now();
    if (!Number.isSafeInteger(now) || startOfFarmDay(now) !== dayStart) {
      return json(409, { error: "BORROW_ALL_FARM_DAY_ROLLED" });
    }
    try {
      const reply = await deps.beginHeld({ actorId: identity.userId, targetId, operationId, targetOperationId, requestId, kind, parentId, dayStart });
      if (!reply || typeof reply !== "object") throw new Error("FARM_BATCH_AUTHORITY_UNAVAILABLE");
      const v = reply as Record<string, unknown>;
      const held = v.membership as Record<string, unknown> | undefined;
      const required = kind === "ASSIST" ? 30 : 50;
      if (held?.held !== true || held.kind !== kind || held.parentId !== parentId ||
          held.dayStart !== dayStart || held.required !== required) {
        throw new Error("FARM_BATCH_AUTHORITY_UNAVAILABLE");
      }
      const qualify = (x: unknown) => Number.isInteger(x) && Number(x) >= 0 && Number(x) <= 2147483647;
      if (v.operationId !== operationId || v.targetOperationId !== targetOperationId ||
          !qualify(v.effectivePaidCrystals) || !qualify(v.targetPaidCrystals)) {
        throw new Error("FARM_BATCH_AUTHORITY_UNAVAILABLE");
      }
      return json(200, { operationId, targetOperationId, effectivePaidCrystals: v.effectivePaidCrystals, targetPaidCrystals: v.targetPaidCrystals, membership: { kind, parentId, dayStart, required, held: true } });
    } catch (error) {
      // A lost acknowledgement is not evidence of absent permits. No
      // compensating End here: use the existing exact saved-pair recovery.
      if (error instanceof Error && ["FRIEND_BATCH_LOCKED", "FARM_BATCH_MEMBERSHIP_BUSY", "BORROW_ALL_FARM_DAY_ROLLED"].includes(error.message)) {
        return json(409, { error: error.message });
      }
      return json(503, { error: "FARM_BATCH_AUTHORITY_UNAVAILABLE" });
    }
  };
}