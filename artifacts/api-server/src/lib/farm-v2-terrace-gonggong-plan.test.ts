import {describe,expect,it} from "vitest";
import { TIAN_POWER, TERRACE_LAYERS, rollTianPower } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";
import {planLockedGonggongTap} from "./farm-v2-terrace-gonggong-plan";

const base={
 layer:13,terraces:TERRACE_LAYERS.map((l,i)=>({layer:i+1,tileCount:l.slots,remaining:0})),
 stoneActive:true,stampRemaining:3,personalScore:"reserved" as const,
 baseStrike:136,naturalMarks:2,charges:{T01:0,T02:0,T03:0},hasUnsupportedDamageEffects:false,
};
describe("unbreakable Gonggong locked writer plan",()=>{
 it("keeps accepting remaining mark taps without tracking or returning stone HP",()=>{
  for(const [i,wave] of [0,.5,1].entries()) {
   const damage=rollTianPower(TIAN_POWER.cap,wave);
   const result=planLockedGonggongTap({...base,stampRemaining:3-i,baseStrike:damage});
   expect(result).toMatchObject({status:"ok",delta:{stampDebit:1,assistDebit:0,personalBreaks:damage,harmony:0,baseFruit:0,marks:2}});
   if(result.status!=="ok") throw Error("no plan");
   expect(result.receipt).toEqual({status:"ok",damage,marks:2});
  }
  expect(planLockedGonggongTap({...base,personalScore:"limit_reached"})).toMatchObject({delta:{personalBreaks:0,marks:2},receipt:{damage:136}});
 });
 it("closes only on native lifecycle, layout and quota, never uses assistance",()=>{
  expect(planLockedGonggongTap({...base,layer:12})).toEqual({status:"unconfirmed"});
  expect(planLockedGonggongTap({...base,stampRemaining:0,assistRemaining:3} as typeof base)).toEqual({status:"daily_limit"});
  expect(planLockedGonggongTap({...base,terraces:base.terraces.slice(0,11)})).toEqual({status:"unconfirmed"});
  expect(planLockedGonggongTap({...base,terraces:base.terraces.map((l,i)=>i===11?{...l,remaining:1}:l)})).toEqual({status:"closed"});
  expect(planLockedGonggongTap({...base,stoneActive:null})).toEqual({status:"unconfirmed"});
  expect(planLockedGonggongTap({...base,stoneActive:false})).toEqual({status:"closed"});
 });
 it("uses existing T03-before-T01 and fails closed when extra T02 cannot commit",()=>{
  expect(planLockedGonggongTap({...base,charges:{T01:3,T02:1,T03:1},t02Draw:1})).toMatchObject({
   delta:{charges:{T01:3,T02:0,T03:0},marks:5,personalBreaks:136},
   receipt:{marks:5,damage:136},
  });
  const pending={...base,charges:{T01:3,T02:1,T03:1},t02Draw:0};
  expect(planLockedGonggongTap(pending)).toEqual({status:"unconfirmed"});
  expect(pending.charges).toEqual({T01:3,T02:1,T03:1});
  expect(planLockedGonggongTap({...base,hasUnsupportedDamageEffects:true})).toEqual({status:"unconfirmed"});
 });
});
