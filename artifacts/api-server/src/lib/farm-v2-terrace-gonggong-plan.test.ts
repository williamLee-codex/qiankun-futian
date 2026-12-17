import {describe,expect,it} from "vitest";
import { TIAN_POWER, TERRACE_LAYERS, rollTianPower } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";
import { parseGonggongOutcome } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Transport";
import {planLockedGonggongTap} from "./farm-v2-terrace-gonggong-plan";

const base={
 layer:13,terraces:TERRACE_LAYERS.map((l,i)=>({layer:i+1,tileCount:l.slots,remaining:0})),
 mountain:{barrier:500},stampRemaining:1,personalScore:"reserved" as const,
 baseStrike:136,naturalMarks:2,charges:{T01:0,T02:0,T03:0},hasUnsupportedDamageEffects:false,
};
describe("locked Gonggong writer plan",()=>{
 it("spends a mark only, uses the same natural base roll and caps score at actual base HP",()=>{
  for(const wave of [0,.5,1]) {
   const result=planLockedGonggongTap({...base,baseStrike:rollTianPower(TIAN_POWER.cap,wave)});
   expect(result.status).toBe("ok");
   if(result.status!=="ok") throw Error("no plan");
   expect(result.delta).toMatchObject({stampDebit:1,assistDebit:0,personalBreaks:result.receipt.damage,harmony:0,baseFruit:0,marks:2});
   expect(parseGonggongOutcome(result.receipt)).toMatchObject({status:"ok",damage:result.receipt.damage,marks:2,barrierLeft:500-result.receipt.damage});
  }
  expect(planLockedGonggongTap({...base,mountain:{barrier:70}})).toMatchObject({delta:{personalBreaks:70},receipt:{damage:70,barrier_left:0}});
  expect(planLockedGonggongTap({...base,personalScore:"limit_reached"})).toMatchObject({delta:{personalBreaks:0,marks:2},receipt:{damage:136}});
 });
 it("refuses old scope, an incomplete/corrupt layout, and use of assistance instead of marks",()=>{
  expect(planLockedGonggongTap({...base,layer:12})).toEqual({status:"unconfirmed"});
  expect(planLockedGonggongTap({...base,stampRemaining:0,assistRemaining:3} as typeof base)).toEqual({status:"daily_limit"});
  expect(planLockedGonggongTap({...base,terraces:base.terraces.slice(0,11)})).toEqual({status:"unconfirmed"});
  expect(planLockedGonggongTap({...base,terraces:base.terraces.map((l,i)=>i===11?{...l,remaining:1}:l)})).toEqual({status:"closed"});
  expect(planLockedGonggongTap({...base,mountain:null})).toEqual({status:"unconfirmed"});
  expect(planLockedGonggongTap({...base,mountain:{barrier:0}})).toEqual({status:"closed"});
 });
 it("uses existing T03-before-T01 logic and fails closed for an uncommittable extra or unknown effect",()=>{
  expect(planLockedGonggongTap({...base,charges:{T01:3,T02:1,T03:1},t02Draw:1})).toMatchObject({
   delta:{charges:{T01:3,T02:0,T03:0},marks:5,personalBreaks:136},
   receipt:{marks:5,damage:136,barrier_left:364},
  });
  const pending={...base,charges:{T01:3,T02:1,T03:1},t02Draw:0};
  expect(planLockedGonggongTap(pending)).toEqual({status:"unconfirmed"});
  expect(pending.charges).toEqual({T01:3,T02:1,T03:1});
  expect(planLockedGonggongTap({...base,hasUnsupportedDamageEffects:true})).toEqual({status:"unconfirmed"});
 });
});
