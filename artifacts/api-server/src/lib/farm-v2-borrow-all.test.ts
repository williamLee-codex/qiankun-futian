import { describe, expect, it, vi } from "vitest";
import { makeBorrowAllPlan, runBorrowAllPlan } from "./farm-v2-borrow-all";

const actor="10000000-0000-4000-8000-000000000001";
const a="10000000-0000-4000-8000-000000000002";
const b="10000000-0000-4000-8000-000000000003";
const c="10000000-0000-4000-8000-000000000004";
const requestId="10000000-0000-4000-8000-000000000005";
const now=Date.parse("2026-12-16T08:00:00+08:00");
const roster={allowed:true,ownerId:actor,friends:[{id:b,farmerEligible:true},{id:a,farmerEligible:false},{id:c,farmerEligible:false}]};
const plan=makeBorrowAllPlan({actorId:actor,requestId,now,verifiedRoster:roster});

describe("borrow from complete trusted roster",()=>{
  it("freezes every verified friend, rejects forged or duplicate rosters, and keeps request IDs deterministic",()=>{
    expect(plan.targets.map(x=>x.targetId)).toEqual([a,b,c]);
    const reversed=makeBorrowAllPlan({actorId:actor,requestId,now,verifiedRoster:{...roster,friends:[...roster.friends].reverse()}});
    expect(reversed).toEqual(plan);
    expect(new Set(plan.targets.map(x=>x.requestId)).size).toBe(3);
    expect(()=>makeBorrowAllPlan({actorId:actor,requestId,now,verifiedRoster:{...roster,ownerId:b}})).toThrow("FRIEND_DAILY_LIMIT_UNVERIFIED");
    expect(()=>makeBorrowAllPlan({actorId:actor,requestId,now,verifiedRoster:{...roster,friends:[roster.friends[0],roster.friends[0]]}})).toThrow("FRIEND_DAILY_LIMIT_UNVERIFIED");
  });
  it("delegates eligibility to the existing locked operation and only counts confirmed success",async()=>{
    const borrow=vi.fn(async({targetId}:{targetId:string})=>{
      if(targetId===b)throw new Error("TARGET_FARMER_ACTIVE");
      return {successful:true,landIds:[targetId===a?5:2]};
    });
    const result=await runBorrowAllPlan({actorId:actor,requestId,savedPlan:plan,now:()=>now,borrow});
    expect(result).toMatchObject({status:"complete",successful:2,skipped:1});
    expect(borrow.mock.calls.map(([p])=>p.targetId)).toEqual([a,b,c]);
  });
  it("counts a borrowed friend once when the existing pet ability affects two distinct fields",async()=>{
    const borrow=vi.fn(async()=>({successful:true,landIds:[4,2]}));
    expect(await runBorrowAllPlan({actorId:actor,requestId,savedPlan:plan,now:()=>now,borrow})).toEqual({
      status:"complete",successful:3,skipped:0,pending:0,
    });
  });
  it("still checks later stored receipts when a changed roster exhausts today's quota early",async()=>{
    const borrow=vi.fn().mockRejectedValueOnce(new Error("BORROW_DAILY_LIMIT"))
      .mockResolvedValueOnce({successful:true,landIds:[4]}).mockRejectedValueOnce(new Error("BORROW_DAILY_LIMIT"));
    expect(await runBorrowAllPlan({actorId:actor,requestId,savedPlan:plan,now:()=>now,borrow}))
      .toEqual({status:"complete",successful:1,skipped:2,pending:0});
  });
  it("retains stable child IDs after an uncertain result without starting later friends",async()=>{
    const posted=new Map<string,string>();
    let unknown=true;
    const borrow=vi.fn(async(p:{targetId:string;requestId:string})=>{
      posted.set(p.requestId,p.targetId);
      if(p.targetId===b&&unknown){unknown=false;throw new Error("LOST_RESPONSE");}
      return {successful:true,landIds:[2]};
    });
    const input={actorId:actor,requestId,savedPlan:plan,now:()=>now,borrow};
    expect(await runBorrowAllPlan(input)).toMatchObject({status:"pending",successful:1,pending:2});
    expect(posted.size).toBe(2);
    expect(await runBorrowAllPlan(input)).toMatchObject({status:"complete",successful:3});
    expect(posted.size).toBe(3);
    expect(borrow.mock.calls[0][0].requestId).toEqual(borrow.mock.calls[2][0].requestId);
  });
  it("cannot use another actor's saved plan and stops before writing after the 05:00 reset",async()=>{
    const borrow=vi.fn(async()=>({successful:true,landIds:[2]}));
    await expect(runBorrowAllPlan({actorId:b,requestId,savedPlan:plan,now:()=>now,borrow})).rejects.toThrow("INVALID_BORROW_ALL_PLAN");
    const times=[now,now,Date.parse("2026-12-17T05:00:00+08:00")];
    const result=await runBorrowAllPlan({actorId:actor,requestId,savedPlan:plan,now:()=>times.shift()!,borrow});
    expect(result).toMatchObject({status:"expired",successful:1,pending:2});
    expect(borrow).toHaveBeenCalledOnce();
  });
});
