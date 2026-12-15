import { describe, expect, it, vi } from "vitest";
import { runJournaledBorrowAll, type BorrowAllJournal, type JournalEntry } from "./farm-v2-borrow-all-journal";

const actor="10000000-0000-4000-8000-000000000001";
const a="10000000-0000-4000-8000-000000000002";
const b="10000000-0000-4000-8000-000000000003";
const requestId="10000000-0000-4000-8000-000000000005";
const now=Date.parse("2026-12-16T08:00:00+08:00");
const roster=(ids:string[])=>({allowed:true,ownerId:actor,friends:ids.map(id=>({id,farmerEligible:false}))});
const memoryJournal=():BorrowAllJournal=>{
  let entry:JournalEntry|null=null;
  return {
    read:async()=>entry,
    putPlan:async plan=>(entry??={plan,receipt:null}),
    seal:async (_actorId,_requestId,receipt)=>{
      if(!entry)throw new Error("MISSING");
      entry.receipt??=receipt;
      return entry.receipt;
    },
  };
};

describe("durable borrow-all coordinator",()=>{
  it("keeps the original roster across an uncertain retry and does not fetch it again",async()=>{
    const journal=memoryJournal();
    const loadRoster=vi.fn(async()=>roster([a]));
    const borrow=vi.fn()
      .mockRejectedValueOnce(new Error("TIMEOUT"))
      .mockResolvedValue({successful:true,landIds:[2]});
    const input={actorId:actor,requestId,now:()=>now,loadRoster,borrow,journal};
    expect(await runJournaledBorrowAll(input)).toMatchObject({status:"pending",pending:1});
    loadRoster.mockResolvedValue(roster([a,b]));
    expect(await runJournaledBorrowAll(input)).toEqual({status:"complete",successful:1,skipped:0,pending:0});
    expect(loadRoster).toHaveBeenCalledOnce();
    expect(borrow.mock.calls[0][0]).toEqual(borrow.mock.calls[1][0]);
    expect(borrow.mock.calls[1][0].targetId).toBe(a);
  });
  it("returns an already completed receipt after reset without invoking any child operation",async()=>{
    const journal=memoryJournal();
    const borrow=vi.fn(async()=>({successful:true,landIds:[2]}));
    const input={actorId:actor,requestId,now:()=>now,loadRoster:async()=>roster([a,b]),borrow,journal};
    const first=await runJournaledBorrowAll(input);
    expect(first).toMatchObject({status:"complete",successful:2});
    const replay=await runJournaledBorrowAll({...input,now:()=>now+86400000});
    expect(replay).toEqual(first);
    expect(borrow).toHaveBeenCalledTimes(2);
  });
  it("reuses the journal for assist without letting a borrow request replay it",async()=>{
    const journal=memoryJournal();
    const assist=vi.fn(async()=>({successful:true,landIds:[1,2,3,4,5]}));
    const input={actorId:actor,requestId,now:()=>now,loadRoster:async()=>roster([a]),borrow:assist,journal};
    const receipt=await runJournaledBorrowAll({...input,kind:"ASSIST"});
    expect(receipt).toEqual({status:"complete",successful:1,skipped:0,pending:0});
    await expect(runJournaledBorrowAll(input)).rejects.toThrow("REQUEST_ID_ACTION_MISMATCH");
    expect(assist).toHaveBeenCalledOnce();
  });
  it("does not start a child when saving the roster fails",async()=>{
    const journal=memoryJournal();
    journal.putPlan=vi.fn(async()=>{throw new Error("UNAVAILABLE");});
    const borrow=vi.fn(async()=>({successful:true,landIds:[2]}));
    await expect(runJournaledBorrowAll({actorId:actor,requestId,now:()=>now,loadRoster:async()=>roster([a]),borrow,journal})).rejects.toThrow("UNAVAILABLE");
    expect(borrow).not.toHaveBeenCalled();
  });
});
