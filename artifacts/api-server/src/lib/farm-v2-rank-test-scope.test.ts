import { afterEach, expect, it, vi } from "vitest";
import { attachRankEarnings, readPublicFarmReceipt, settledHarvestRank, writeFarmReceipt } from "./farm-v2-rank-receipt";
import { harvestRankEvent } from "./farm-v2-rank-earnings";
const owner="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
const now=Date.parse("2026-12-18T01:00:00Z");
function evidence(memberId: string) {
 return harvestRankEvent({memberId,requestId:"harvest-scope-qa",occurredAt:now,completed:true},{landId:1,creditedQuantity:20,newcomerExtraQuantity:0},"manual");
}
afterEach(() => vi.unstubAllEnvs());
it("only captures the designated account in a scoped production test, including mixed receipts",async()=>{
 vi.stubEnv("FARM_V2_RANK_EARNINGS_CAPTURE","1");
 vi.stubEnv("FARM_V2_RANK_EARNINGS_TEST_ACTOR",owner);
 expect(settledHarvestRank(other,"harvest-scope-qa",now,"manual",1,20,0)).toBeNull();
 const raw=attachRankEarnings({ok:true},[evidence(owner),evidence(other)]);
 const fence=vi.fn();
 const receipt=await writeFarmReceipt(raw,fence);
 expect(receipt).toEqual({ok:true,_farmRankEarningsV1:[evidence(owner)]});
 expect(readPublicFarmReceipt(receipt)).toEqual({ok:true});
 expect(fence).toHaveBeenCalledOnce();
});
it("rejects a malformed explicit QA actor without changing the existing public mode",async()=>{
 vi.stubEnv("FARM_V2_RANK_EARNINGS_CAPTURE","1");
 vi.stubEnv("FARM_V2_RANK_EARNINGS_TEST_ACTOR","");
 const fence=vi.fn();
 expect(await writeFarmReceipt(attachRankEarnings({ok:true},[evidence(owner)]),fence)).toEqual({ok:true});
 expect(fence).not.toHaveBeenCalled();
 vi.stubEnv("FARM_V2_RANK_EARNINGS_TEST_ACTOR",undefined);
 vi.stubEnv("FARM_V2_RANK_EARNINGS_TEST_ONLY","1");
 expect(await writeFarmReceipt(attachRankEarnings({ok:true},[evidence(owner)]),fence)).toEqual({ok:true});
 vi.stubEnv("FARM_V2_RANK_EARNINGS_TEST_ONLY",undefined);
 expect(await writeFarmReceipt(attachRankEarnings({ok:true},[evidence(other)]),fence)).toEqual({ok:true,_farmRankEarningsV1:[evidence(other)]});
});
