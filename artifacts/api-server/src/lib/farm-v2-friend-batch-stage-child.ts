import {pool} from "@workspace/db";
import { startOfFarmDay } from "../../../qiankun-farm/src/game/v2/timeRuntime";
import { friendBatchChildId, verifyFriendBatchUnlock, type BatchChildAction, type FriendBatchKind } from "./farm-v2-borrow-all";
import { farmAuthorityPool } from "./farm-v2-authority";
import { withFarmFriendAuthority } from "./farm-v2-friend-authority";
import { mutateFarmV2FriendOneClick } from "./farm-v2-friend-actions";
import { assertFriendBatchStageCoreActor, readFriendBatchStageCoreRoster } from "./farm-v2-friend-batch-stage-core";
import { oneClickLoopbackOnly } from "./farm-friend-one-click-http-policy";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const refused = () => new Error("FRIEND_PROOF_NOT_CONFIRMED");
const clockRolled = () => new Error("BORROW_ALL_FARM_DAY_ROLLED");

function receipt(value: unknown, kind: FriendBatchKind) {
  const x = value as {oneClick?:unknown; successful?:unknown; landIds?:unknown} | null;
  if (x?.oneClick !== true || typeof x.successful !== "boolean" || !Array.isArray(x.landIds) ||
      (x.successful ? x.landIds.length < 1 || x.landIds.length > (kind === "ASSIST" ? 5 : 2) : x.landIds.length !== 0) ||
      new Set(x.landIds).size !== x.landIds.length ||
      x.landIds.some(n => !Number.isInteger(n) || n < (kind === "ASSIST" ? 1 : 2) || n > 5))
    throw refused();
  return {successful:x.successful,landIds:[...x.landIds] as number[]};
}

/** Unmounted isolated child adapter; the existing mutation retains all its guards.
 * The caller uses the staged batch journal/lock and passes only a saved plan child.
 */
export async function bindStagedFriendBatchChild(input: {
  actorId: string; launchToken: string; requestId: string; kind: FriendBatchKind; batchAuthority?: "held-v1";
}) {
  const {actorId,launchToken,requestId,kind} = input;
  async function assertLocal() {
    if (process.env.FARM_V2_FRIEND_BATCH_CHILD_STAGING !== "1" ||
        !oneClickLoopbackOnly(process.env,"127.0.0.1") ||
        pool.options?.connectionString !== process.env.DATABASE_URL ||
        farmAuthorityPool.options?.connectionString !== process.env.DATABASE_URL)
      throw new Error("FARM_FRIEND_ONE_CLICK_DISPOSABLE_ONLY");
    const scope = await pool.query("select inet_server_addr()='127.0.0.1'::inet AND current_database()='farm_v2_friend_one_click' AS isolated");
    if (scope.rows[0]?.isolated !== true) throw new Error("FARM_FRIEND_ONE_CLICK_DISPOSABLE_ONLY");
  }
  if (!uuid.test(actorId) || !uuid.test(requestId) || (kind !== "BORROW" && kind !== "ASSIST")) throw refused();
  await assertLocal();
  await assertFriendBatchStageCoreActor({actorId,launchToken});
  function check(action: BatchChildAction) {
    const {targetId, expectedFarmDayStart} = action;
    if (action.actorId !== actorId || !uuid.test(targetId) || targetId === actorId ||
        !Number.isSafeInteger(expectedFarmDayStart) || expectedFarmDayStart < 0 ||
        startOfFarmDay(expectedFarmDayStart) !== expectedFarmDayStart ||
        action.requestId !== friendBatchChildId(actorId,requestId,targetId,kind)) throw refused();
    const prefix = kind === "BORROW" ? "farm-borrow-all:" : "farm-assist-all:";
    return prefix + expectedFarmDayStart + ":" + action.requestId;
  }
  async function lookupReceipt(action: BatchChildAction) {
    const childKey = check(action);
    await assertLocal();
    const result = await pool.query(
      "select action,response,transaction_state from public.farm_v2_mutation where user_id=$1 and request_id=$2",
      [actorId, childKey],
    );
    const row = result.rows[0];
    if (!row || row.transaction_state !== "COMPLETED") return null;
    if (row.action !== `FRIEND:${kind}:${action.targetId}:AUTO`) throw refused();
    return receipt(row.response,kind);
  }
  // Only cache this freshly authenticated invocation, never beyond a request
  // or after a relationship/qualification refusal. Child grants are still live.
  let roster: ReturnType<typeof readFriendBatchStageCoreRoster> | undefined;
  const loadRoster = async () => verifyFriendBatchUnlock(
    await (roster ??= readFriendBatchStageCoreRoster({actorId,launchToken})), actorId, kind,
  );
  return {
    lookupReceipt, loadRoster,
    async borrow(action: BatchChildAction) {
      const childKey = check(action);
      const saved = await lookupReceipt(action);
      if (saved) return saved;
      if (startOfFarmDay(Date.now()) !== action.expectedFarmDayStart) throw clockRolled();
      const op = {userId:actorId,targetId:action.targetId,requestId:childKey,
        kind,launchToken,expectedFarmDayStart:action.expectedFarmDayStart, ...(input.batchAuthority==="held-v1"?{batch:{parentId:requestId,dayStart:action.expectedFarmDayStart}}:{})};
      try {
        return receipt(await withFarmFriendAuthority(op, async () => {
          // Recheck after both permits were issued; original native mutation
          // also checks the day inside the actual owner-locked transaction.
          if (startOfFarmDay(Date.now()) !== action.expectedFarmDayStart) throw clockRolled();
          return mutateFarmV2FriendOneClick(op,loadRoster);
        }),kind);
      } catch(error) {
        // After a transport loss or unsuccessful end, an exact durable receipt
        // can be acknowledged without a new permit or a second game mutation.
        const committed = await lookupReceipt(action);
        if (committed) return committed;
        if (error instanceof Error && ["MUTUAL_FRIEND_REQUIRED","FRIEND_DAILY_LIMIT_UNVERIFIED"].includes(error.message)) {
          roster = undefined;
          await loadRoster();
        }
        throw error;
      }
    },
  };
}
