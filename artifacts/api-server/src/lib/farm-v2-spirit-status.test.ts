import { describe,expect,it,vi } from "vitest";
import { readFarmV2SpiritStatus, readCommittedFarmV2SpiritStatus } from "./farm-v2-spirit-status";

vi.mock("drizzle-orm",()=>({sql:(parts:TemplateStringsArray,...values:unknown[])=>({parts,values})}));
const now=Date.UTC(2026,11,17);
const input={userId:"fixture",petState:{owned:["\u5c0b\u661f\u72ac","\u8f9f\u90aa\u72fb\u730a"],activePetId:"\u8f9f\u90aa\u72fb\u730a",activeUntil:now+1},effectivePaidCrystals:799,now};

describe("released 0051 spirit status",()=>{
 it("projects authoritative active, entitlement, expiry and independent revised-chance toggle",()=>{
  expect(readFarmV2SpiritStatus(input,{FARM_V2_VERIFIED_SPIRIT_CHANCES:"1"})).toMatchObject({
   owned:["\u5c0b\u661f\u72ac","\u8f9f\u90aa\u72fb\u730a","\u566c\u6642\u8ae6\u807d","\u4e7e\u5764\u9e92\u9e9f"],
   active:{id:"\u8f9f\u90aa\u72fb\u730a",untilMs:now+1},borrowProtectionPercent:30,fixedYieldEnabled:false,fields:[],revisedChanceEnabled:true,
  });
  const expired=readFarmV2SpiritStatus({...input,now:now+1},{});
  expect(expired.active).toBeNull();
  expect(expired.borrowProtectionPercent).toBe(0);
  expect(expired).not.toHaveProperty("revisedChanceEnabled");
 });
 it("does not infer yield activation from owned or active pet without matching DB evidence",async()=>{
  const dog={...input,petState:{...input.petState,activePetId:"\u5c0b\u661f\u72ac"}};
  const env={FARM_V2_FARMER_SPIRIT_HISTORY:"1"};
  const reader={execute:async()=>({rows:[{available:false}]})};
  expect((await readCommittedFarmV2SpiritStatus(reader,dog,env)).fixedYieldEnabled).toBe(false);
  const proved=(pet:string)=>({execute:vi.fn()
   .mockResolvedValueOnce({rows:[{available:true}]})
   .mockResolvedValueOnce({rows:[{timeline:{activeFromMs:now,baseline:{pet,untilMs:now+1},events:[]}}]})});
  const exact=proved("\u5c0b\u661f\u72ac");
  expect((await readCommittedFarmV2SpiritStatus(exact,dog,env)).fixedYieldEnabled).toBe(true);
  expect(exact.execute).toHaveBeenCalledTimes(2);
  expect((await readCommittedFarmV2SpiritStatus(proved("\u4e7e\u5764\u9e92\u9e9f"),dog,env)).fixedYieldEnabled).toBe(false);
 });
});
