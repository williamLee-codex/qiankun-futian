import type { BorrowAllResult, FriendBatchKind } from "./farm-v2-borrow-all";
import { runJournaledBorrowAll } from "./farm-v2-borrow-all-journal";
import { bindStagedFriendBatchChild } from "./farm-v2-friend-batch-stage-child";
import { makeCoreVerifiedStagedFriendBatchJournal, type StageSession } from "./farm-v2-friend-batch-stage-journal";

type Stage = StageSession & {
  withBatchLock: (key:string,run:()=>Promise<BorrowAllResult>)=>Promise<BorrowAllResult|null>;
};

/** Unmounted: a private staging group uses a dedicated batch lock, not any actor,
 * land or Core permit. Every child still takes its own pair of original locks. */
export async function runStagedFriendBatch(input: {
  actorId:string; launchToken:string; requestId:string; kind:FriendBatchKind;
}, stage: Stage) {
  const child = await bindStagedFriendBatchChild(input);
  const journal = await makeCoreVerifiedStagedFriendBatchJournal(stage,input);
  const deadline = performance.now() + 20000;
  const {actorId,requestId,kind} = input;
  return runJournaledBorrowAll({
    actorId,requestId,kind, journal, now:Date.now,
    loadRoster:child.loadRoster, lookupReceipt:child.lookupReceipt, borrow:child.borrow,
    hasBudget:()=>performance.now()<deadline,
    runExclusive:run=>stage.withBatchLock("farm-v2-stage-friend-batch:"+actorId+":"+requestId,run),
  });
}
