import { farmAuthorityContext } from "./farm-v2-authority-context";
import { assertFriendBatchStageCoreActor } from "./farm-v2-friend-batch-stage-core";
import type { BorrowAllJournal, JournalEntry } from "./farm-v2-borrow-all-journal";

type Query = (sql: string, args?: readonly unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
export type StageSession = { transaction<T>(fn: (query: Query) => Promise<T>): Promise<T> };

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const reject = () => new Error("FARM_FRIEND_BATCH_SUBJECT_MISMATCH");
const missing = () => new Error("INVALID_BORROW_ALL_JOURNAL");

/** Staging SQL runtime only. Never import into a public route before Core roster and child grants exist.
 * stage is a private service connection, not an arbitrary caller's SQL session.
 */
export function makeStagedFriendBatchJournal(
  stage: StageSession, actor: string, env = process.env,
): BorrowAllJournal {
  const authority = farmAuthorityContext.getStore();
  if (env.FARM_V2_FRIEND_BATCH_STAGING_JOURNAL !== "1") throw new Error("FARM_FRIEND_BATCH_STAGING_ONLY");
  if (!uuid.test(actor) || !authority || authority.userId !== actor || !uuid.test(authority.operationId)) throw reject();
  return boundJournal(stage,actor,() => farmAuthorityContext.getStore() === authority);
}

/** Read identity only; never hold actor/game locks around the whole batch. */
export async function makeCoreVerifiedStagedFriendBatchJournal(stage: StageSession, input:{
  actorId:string; launchToken:string; requestId:string;
}): Promise<BorrowAllJournal> {
  const {actorId,launchToken,requestId} = input;
  if (process.env.FARM_V2_FRIEND_BATCH_STAGING_JOURNAL !== "1" || !uuid.test(actorId) || !uuid.test(requestId))
    throw reject();
  await assertFriendBatchStageCoreActor({actorId,launchToken});
  return boundJournal(stage,actorId,(_requestId) => _requestId === requestId);
}

function boundJournal(stage: StageSession, actor: string, stillBound: (requestId:string)=>boolean): BorrowAllJournal {
  async function call(op: string, subject: string, requestId: string, payload: unknown = null): Promise<JournalEntry | null> {
    if (subject !== actor || !uuid.test(requestId) || !stillBound(requestId)) throw reject();
    return stage.transaction(async (query) => {
      await query("select pg_catalog.set_config('farm_v2.friend_batch_actor',$1,true)", [actor]);
      const { rows: [row] } = await query(
        "select farm_friend_batch_stage.apply($1::text,$2::uuid,$3::uuid,$4::jsonb) as entry",
        [op, actor, requestId, payload === null ? null : JSON.stringify(payload)],
      );
      const result = row?.entry as JournalEntry | null | undefined;
      if (result === null && op === "read") return null;
      if (!result?.plan || result.plan.actorId !== actor || result.plan.requestId !== requestId ||
          (result.receipt === undefined || !result.progress)) throw missing();
      return result;
    });
  }
  return {
    read: (subject, requestId) => call("read",subject,requestId),
    async putPlan(plan) {
      const entry = await call("put",plan.actorId,plan.requestId,plan);
      if (!entry) throw missing();
      return entry;
    },
    async checkpoint(subject, requestId, progress) { await call("checkpoint",subject,requestId,progress); },
    async seal(subject, requestId, receipt) {
      const entry = await call("seal",subject,requestId,receipt);
      if (!entry?.receipt) throw missing();
      return entry.receipt;
    },
  };
}
