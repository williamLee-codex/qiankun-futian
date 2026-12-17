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
    checkpoint:async (_actorId,_requestId,progress)=>{if(!entry)throw new Error("MISSING");entry.progress=progress;},
    seal:async (_actorId,_requestId,receipt)=>{
      if(!entry)throw new Error("MISSING");
      entry.receipt??=receipt;
      return entry.receipt;
    },
  };
};

describe("durable borrow-all coordinator",()=>{
  it("continues a timed-out 80-friend run after its saved prefix, even when most friends were skipped",async()=>{
    const ids=Array.from({length:80},(_,i)=>"20000000-0000-4000-8000-"+String(i).padStart(12,"0"));
    const journal=memoryJournal();
    let spent=0;
    const borrow=vi.fn(async({targetId}:{targetId:string})=>{
      spent++;
      if(targetId!==ids[5]&&targetId!==ids[79])throw new Error("TARGET_FARMER_ACTIVE");
      return {successful:true,landIds:[4]};
    });
    const input={actorId:actor,requestId,now:()=>now,loadRoster:async()=>roster(ids),borrow,journal,hasBudget:()=>spent<20};
    expect(await runJournaledBorrowAll(input)).toEqual({status:"pending",successful:1,skipped:19,pending:60});
    spent=0;
    expect(await runJournaledBorrowAll(input)).toMatchObject({status:"pending",successful:1,skipped:39,pending:40});
    spent=0;
    expect(await runJournaledBorrowAll(input)).toMatchObject({status:"pending",pending:20});
    spent=0;
    expect(await runJournaledBorrowAll(input)).toEqual({status:"complete",successful:2,skipped:78,pending:0});
    expect(borrow).toHaveBeenCalledTimes(80);
    expect(await runJournaledBorrowAll({...input,now:()=>now+86400000})).toMatchObject({status:"complete",successful:2});
    expect(borrow).toHaveBeenCalledTimes(80);
  });
  it("returns the persisted prefix during contention and does not act on remaining targets after 05:00",async()=>{
    const journal=memoryJournal();
    const borrow=vi.fn(async()=>({successful:true,landIds:[4]}));
    const input={actorId:actor,requestId,now:()=>now,loadRoster:async()=>roster([a,b]),borrow,journal,hasBudget:()=>borrow.mock.calls.length<1};
    expect(await runJournaledBorrowAll(input)).toEqual({status:"pending",successful:1,skipped:0,pending:1});
    expect(await runJournaledBorrowAll({...input,runExclusive:async()=>null})).toEqual({status:"pending",successful:1,skipped:0,pending:1});
    expect(await runJournaledBorrowAll({...input,now:()=>now+86400000})).toEqual({status:"expired",successful:1,skipped:0,pending:1});
    expect(borrow).toHaveBeenCalledTimes(1);
  });
  it("reads only the original committed receipt if cut off after the action committed but before saving the checkpoint",async()=>{
    const journal=memoryJournal();
    const record=new Map<string,{successful:boolean;landIds:number[]}>();
    let nowMs=now;
    const borrow=vi.fn(async(child:{requestId:string})=>{
      record.set(child.requestId,{successful:true,landIds:[4]});
      throw new Error("LOST_AFTER_COMMIT");
    });
    const lookupReceipt=vi.fn(async(child:{requestId:string})=>record.get(child.requestId)??null);
    const input={actorId:actor,requestId,now:()=>nowMs,loadRoster:async()=>roster([a,b]),borrow,journal,lookupReceipt};
    expect(await runJournaledBorrowAll(input)).toEqual({status:"pending",successful:0,skipped:0,pending:2});
    nowMs+=86400000;
    const expired={status:"expired",successful:1,skipped:0,pending:1};
    expect(await runJournaledBorrowAll(input)).toEqual(expired);
    expect(await runJournaledBorrowAll(input)).toEqual(expired);
    expect(borrow).toHaveBeenCalledTimes(1);
    expect(lookupReceipt.mock.calls[0][0]).toEqual(borrow.mock.calls[0][0]);
    expect((await journal.read(actor,requestId))?.receipt).toBeNull();
  });
  it("seals an expired batch only when its last missing checkpoint is proven by the old receipt",async()=>{
    const journal=memoryJournal();
    const loadRoster=vi.fn(async()=>roster([a]));
    const borrow=vi.fn(async()=>{throw new Error("LOST_AFTER_COMMIT");});
    const lookupReceipt=vi.fn(async()=>({successful:true,landIds:[4]}));
    const input={actorId:actor,requestId,now:()=>now,loadRoster,borrow,journal,lookupReceipt};
    await runJournaledBorrowAll(input);
    const next={...input,now:()=>Date.parse("2026-12-17T05:00:00+08:00")};
    const settled={status:"complete",successful:1,skipped:0,pending:0};
    expect(await runJournaledBorrowAll(next)).toEqual(settled);
    expect(await runJournaledBorrowAll(next)).toEqual(settled);
    expect(borrow).toHaveBeenCalledOnce();
    expect(lookupReceipt).toHaveBeenCalledOnce();
    expect(loadRoster).toHaveBeenCalledOnce();
  });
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
  it("stops before a later child when checkpoint acknowledgement is lost, then resumes the saved prefix",async()=>{
    const journal=memoryJournal();
    const save=journal.checkpoint!;
    let lost=true;
    journal.checkpoint=vi.fn(async(actorId,requestId,progress)=>{
      await save(actorId,requestId,progress);
      if(lost){lost=false;throw new Error("CHECKPOINT_ACK_LOST");}
    });
    const borrow=vi.fn(async({targetId}:{targetId:string})=>{
      if(targetId===a) return {successful:true,landIds:[4]};
      return {successful:false,landIds:[]};
    });
    const input={actorId:actor,requestId,now:()=>now,loadRoster:async()=>roster([a,b]),borrow,journal};
    expect(await runJournaledBorrowAll(input)).toEqual({status:"pending",successful:0,skipped:0,pending:2});
    expect(borrow.mock.calls.map(([child])=>child.targetId)).toEqual([a]);
    expect((await journal.read(actor,requestId))?.progress).toEqual({successful:1,skipped:0});
    expect(await runJournaledBorrowAll(input)).toEqual({status:"complete",successful:1,skipped:1,pending:0});
    expect(borrow.mock.calls.map(([child])=>child.targetId)).toEqual([a,b]);
  });
});