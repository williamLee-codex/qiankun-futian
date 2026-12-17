import {expect,it,vi} from "vitest";
import {planTerraceMarkTalismanTap,planTerraceT06} from "./farm-v2-terrace-talisman-engine";

it("consumes T03 before T01, exactly one T02 charge for primary, and never consumes other charges for the extra hit",()=>{
 const charges={T01:3,T02:3,T03:1,T05:2,T11:1};
 const land=planTerraceMarkTalismanTap({charges,kind:"mark",marks:2,t02Draw:0});
 expect(land).toMatchObject({primaryMarks:5,charges:{T01:3,T02:2,T03:0,T05:2,T11:1},extraHit:{
  kind:"damage_only",consumeOtherTalismanCharges:false,consumeTapQuota:false,awardMarks:false,triggerTalismanRolls:false}});
 expect(charges).toEqual({T01:3,T02:3,T03:1,T05:2,T11:1});
 const next=planTerraceMarkTalismanTap({charges:land.charges,kind:"mark",marks:1,t02Draw:1});
 expect(next).toEqual({primaryMarks:3,charges:{T01:2,T02:1,T03:0,T05:2,T11:1},extraHit:null});
 expect(planTerraceMarkTalismanTap({charges,kind:"assist",marks:0})).toEqual({primaryMarks:0,charges,extraHit:null});
});

it("uses independently drawn 80–120 only on remaining unique obstacles and rejects bad server draws",()=>{
 const pickIndex=vi.fn(()=>0), drawDamage=vi.fn().mockReturnValueOnce(80).mockReturnValueOnce(120);
 const tiles=[{slot:3,barrier:300},{slot:2,barrier:0},{slot:1,barrier:30}];
 expect(planTerraceT06({tiles,inBuzhou:false,pickIndex,drawDamage})).toEqual({
  status:"ok",consume:true,targets:[{slot:1,damage:30,barrierLeft:0,cleared:true},
   {slot:3,damage:120,barrierLeft:180,cleared:false}]});
 expect(drawDamage).toHaveBeenCalledTimes(2);
 expect(pickIndex.mock.calls).toEqual([[2],[1]]);
 expect(planTerraceT06({tiles:[],inBuzhou:false,pickIndex,drawDamage}).consume).toBe(false);
 expect(planTerraceT06({tiles,inBuzhou:true,pickIndex,drawDamage}).consume).toBe(false);
 expect(drawDamage).toHaveBeenCalledTimes(2);
 expect(()=>planTerraceT06({tiles,inBuzhou:false,pickIndex,drawDamage:()=>121})).toThrow("INVALID_TERRACE_T06_DAMAGE");
});
