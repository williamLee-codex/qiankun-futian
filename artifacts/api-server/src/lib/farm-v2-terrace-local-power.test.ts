import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import { readNaturalTapPowerPrerequisites, TERRACE_TAP_PAID_ACTION } from "./farm-v2-terrace-local-power";
const actorId="a1111111-1111-4111-8111-111111111111";
const operationId="a2222222-2222-4222-8222-222222222222";
const scope={actorId,requestId:"tap:1"};
const paid={userId:actorId,operationId,qualification:999};
const dog="\u5c0b\u661f\u72ac", lion="\u8f9f\u90aa\u72fb\u730a", divine="\u4e7e\u5764\u9e92\u9e9f";
const state={
 access_state:{historicallyUnlocked:[3,1,2,4,5,6],firstUnlockedAt:{1:0,2:12,3:13,4:14,5:15,6:16},accessActive:[1,2,3]},
 pet_state:{owned:[dog,lion,divine],activePetId:null,activeUntil:0},
 farmer_state:{enabled:false},effective_paid_crystals:0,
};
const fixture=(row:Record<string,unknown>=state, attempt="OPEN")=>{
 const execute=vi.fn().mockResolvedValueOnce({rows:[{state:attempt}]}).mockResolvedValueOnce({rows:[row]});
 return {execute};
};
describe("private natural tap power prereqs",()=>{
 it("locks the exact paid attempt and historic actor row, without emitting any strike or accepting caller totals",async()=>{
  const tx=fixture();
  const res=await farmAuthorityContext.run(paid,()=>readNaturalTapPowerPrerequisites(tx,scope));
  expect(res).toEqual({status:"NOT_READY",reason:"DURABLE_FRIEND_PROOF_REQUIRED",local:{
   historicLands:[1,2,3,4,5,6],heldPetGrades:["fan","ling","xian","shen"],farmerEntitled:true,
  }});
  const dialect=new PgDialect();
  const [lock,player]=tx.execute.mock.calls.map(([q])=>dialect.sqlToQuery(q));
  expect(lock?.params).toEqual([operationId,actorId,scope.requestId,TERRACE_TAP_PAID_ACTION]);
  expect(lock?.sql).toMatch(/request_id=\$3\s+AND action=\$4 FOR SHARE/);
  expect(player?.params).toEqual([actorId]);
  expect(player?.sql).toMatch(/first_farm_entered_at IS NOT NULL FOR SHARE/);
 });
 it("refunded milestone pets go away without removing historical land rights; activation and yesterday's cached paid value are not sources",async()=>{
  for(const [qualification,grades] of [[449,["fan","ling"]],[450,["fan","ling","xian"]],[799,["fan","ling","xian","shen"]]] as const){
   const tx=fixture({...state,farmer_state:{enabled:true},effective_paid_crystals:9999});
   expect(await farmAuthorityContext.run({...paid,qualification},()=>readNaturalTapPowerPrerequisites(tx,scope)))
    .toMatchObject({status:"NOT_READY",local:{historicLands:[1,2,3,4,5,6],heldPetGrades:grades,farmerEntitled:false}});
  }
 });
 it("fails without authenticated matching Core authority or with a settled attempt",async()=>{
  const tx=fixture();
  expect(await readNaturalTapPowerPrerequisites(tx,scope)).toMatchObject({reason:"PAID_AUTHORITY_UNVERIFIED"});
  expect(await farmAuthorityContext.run({...paid,userId:operationId},()=>readNaturalTapPowerPrerequisites(tx,scope))).toMatchObject({reason:"PAID_AUTHORITY_UNVERIFIED"});
  expect(await farmAuthorityContext.run({...paid,targetQualification:0},()=>readNaturalTapPowerPrerequisites(tx,scope))).toMatchObject({reason:"PAID_AUTHORITY_UNVERIFIED"});
  expect(tx.execute).not.toHaveBeenCalled();
  const settled=fixture(state,"SETTLED");
  expect(await farmAuthorityContext.run(paid,()=>readNaturalTapPowerPrerequisites(settled,scope))).toMatchObject({reason:"PAID_AUTHORITY_UNVERIFIED"});
  expect(settled.execute).toHaveBeenCalledTimes(1);
 });
 it("does not treat absent or malformed holdings or unlock audit as zero",async()=>{
  for(const row of [
   {...state,pet_state:{}},
   {...state,pet_state:{owned:[dog,dog]}},
   {...state,access_state:{historicallyUnlocked:[1,2],firstUnlockedAt:{1:0}}},
   {...state,access_state:{historicallyUnlocked:[1,8],firstUnlockedAt:{1:0,8:15}}},
  ]){
   const tx=fixture(row);
   expect(await farmAuthorityContext.run(paid,()=>readNaturalTapPowerPrerequisites(tx,scope))).toEqual({status:"NOT_READY",reason:"LOCKED_FARM_STATE_UNVERIFIED"});
  }
 });
});
