import { makeBorrowAllPlan, runBorrowAllPlan, type BorrowAllPlan, type BorrowAllResult, type FriendBatchKind } from "./farm-v2-borrow-all";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export type CompleteBorrowAll = BorrowAllResult & {status:"complete";pending:0};
export type JournalEntry = {plan:BorrowAllPlan;receipt:CompleteBorrowAll|null};
export type BorrowAllJournal = {
  read(actorId:string,requestId:string):Promise<JournalEntry|null>;
  putPlan(plan:BorrowAllPlan):Promise<JournalEntry>;
  seal(actorId:string,requestId:string,receipt:CompleteBorrowAll):Promise<CompleteBorrowAll>;
};

export async function runJournaledBorrowAll(input:{
  actorId:string;requestId:string;kind?:FriendBatchKind;now:()=>number;loadRoster:()=>Promise<unknown>;
  borrow:Parameters<typeof runBorrowAllPlan>[0]["borrow"];
  journal:BorrowAllJournal;
}):Promise<BorrowAllResult> {
  const {actorId,requestId,kind="BORROW",now,loadRoster,borrow,journal}=input;
  if(!uuid.test(actorId)||!uuid.test(requestId))throw new Error("INVALID_BORROW_ALL_PLAN");
  const existing=await journal.read(actorId,requestId);
  const entry=existing??await journal.putPlan(makeBorrowAllPlan({
    actorId,requestId,kind,now:now(),verifiedRoster:await loadRoster(),
  }));
  if(entry.plan.actorId!==actorId||entry.plan.requestId!==requestId)throw new Error("INVALID_BORROW_ALL_PLAN");
  if((entry.plan.kind??"BORROW")!==kind)throw new Error("REQUEST_ID_ACTION_MISMATCH");
  if(entry.receipt)return entry.receipt;
  const result=await runBorrowAllPlan({actorId,requestId,savedPlan:entry.plan,now,borrow});
  if(result.status!=="complete")return result;
  // Do not seal an expired/uncertain run with counts that omit old applied children.
  return journal.seal(actorId,requestId,{...result,status:"complete",pending:0});
}

type Query = (sql:string,params:readonly unknown[])=>Promise<{rows:Record<string,unknown>[]}>;
const fields="plan,receipt";
const space="farm_v2_borrow_all_qa.batches";
const decode=(row:Record<string,unknown>|undefined):JournalEntry|null=>{
  if(!row)return null;
  if(!row.plan||typeof row.plan!=="object"||Array.isArray(row.plan)||
     (row.receipt!==null&&(!row.receipt||typeof row.receipt!=="object"||Array.isArray(row.receipt)))){
    throw new Error("INVALID_BORROW_ALL_JOURNAL");
  }
  return {plan:row.plan as BorrowAllPlan,receipt:row.receipt as JournalEntry["receipt"]};
};
/** QA only. Each call uses a short independent statement and holds no actor/game lock. */
export function makeQaBorrowAllJournal(query:Query):BorrowAllJournal {
  async function scope(){
    const {rows}=await query(
      "select current_database()='farm_v2_friend_one_click' and inet_server_addr()='127.0.0.1'::inet as isolated",[]);
    if(rows[0]?.isolated!==true)throw new Error("FARM_BORROW_ALL_JOURNAL_DISPOSABLE_ONLY");
  }
  async function read(actorId:string,requestId:string){
    await scope();
    const r=await query("select "+fields+" from "+space+" where actor_id=$1::uuid and request_id=$2::uuid",[actorId,requestId]);
    return decode(r.rows[0]);
  }
  return {
    read,
    async putPlan(plan){
      await scope();
      const r=await query("insert into "+space+"(actor_id,request_id,plan) values($1::uuid,$2::uuid,$3::jsonb) on conflict do nothing returning "+fields,
        [plan.actorId,plan.requestId,JSON.stringify(plan)]);
      // INSERT considers the conflicting transaction even if it was not visible
      // in its original statement snapshot. A fresh SELECT reads the winner.
      const value=decode(r.rows[0])??await read(plan.actorId,plan.requestId);
      if(!value)throw new Error("INVALID_BORROW_ALL_JOURNAL");
      return value;
    },
    async seal(actorId,requestId,receipt){
      await scope();
      const r=await query("update "+space+" set receipt=$3::jsonb where actor_id=$1::uuid and request_id=$2::uuid and receipt is null returning "+fields,
        [actorId,requestId,JSON.stringify(receipt)]);
      const value=decode(r.rows[0])??await read(actorId,requestId);
      if(!value?.receipt)throw new Error("INVALID_BORROW_ALL_JOURNAL");
      return value.receipt;
    },
  };
}
