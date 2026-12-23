import {describe,expect,it} from "vitest";
import {farmTaskPeriods,hasDailyTaskReward,hasWeeklyTaskReward} from "./farmTaskRewardStatus";
import type {DailyActivitySnapshot} from "./dailyActivityTypes";
import type {FarmRecurringTaskSnapshot} from "./recurringTaskTypes";

const before=Date.parse("2026-12-20T20:59:59Z"); // Sunday Taiwan 04:59:59 on Monday civil date
const after=Date.parse("2026-12-20T21:00:00Z");
const daily=(eligible:boolean,claimed:boolean):DailyActivitySnapshot=>({status:"ready",day:"2026-12-20",points:40,maximum:120,tasks:Array.from({length:6},(_,i)=>({id:String(i),label:"task",target:1,progress:0,complete:false})),milestones:[{activity:30,reward:"coins",eligible,claimed},{activity:60,reward:"pot",eligible:false,claimed:false},{activity:100,reward:"sand",eligible:false,claimed:false}]});
const row={id:"feed" as const,target:5,progress:5,available:true,eligible:true,complete:true,claimed:false,reward:{item:"coins" as const,quantity:20}};
const weekly=(overrides:Partial<FarmRecurringTaskSnapshot>={}):FarmRecurringTaskSnapshot=>({status:"ready",dailyKey:"2026-12-20",weeklyKey:"2026-12-14",weeklyClaimOpen:true,hasUnclaimed:true,daily:[{...row,id:"plant"}],weekly:[row],...overrides});

describe("authoritative reward indicators",()=>{
 it("does not light for retired daily recurring rows, unmet or claimed weekly rows",()=>{
  expect(hasWeeklyTaskReward(weekly({weekly:[{...row,claimed:true}]}),"2026-12-14")).toBe(false);
  expect(hasWeeklyTaskReward(weekly({weekly:[{...row,eligible:false}]}),"2026-12-14")).toBe(false);
  expect(hasWeeklyTaskReward(weekly({weekly:[{...row,complete:false}]}),"2026-12-14")).toBe(false);
  expect(hasWeeklyTaskReward(weekly({weekly:[{...row,available:false}]}),"2026-12-14")).toBe(false);
  expect(hasWeeklyTaskReward(weekly({weeklyClaimOpen:false}),"2026-12-14")).toBe(false);
  expect(hasWeeklyTaskReward(weekly({hasUnclaimed:false}),"2026-12-14")).toBe(true);
 });
 it("only lights an eligible unclaimed daily activity milestone",()=>{
  expect(hasDailyTaskReward(daily(true,false),"2026-12-20")).toBe(true);
  expect(hasDailyTaskReward(daily(true,true),"2026-12-20")).toBe(false);
  expect(hasDailyTaskReward(daily(false,false),"2026-12-20")).toBe(false);
  expect(hasDailyTaskReward({...daily(true,false),status:"not_ready"},"2026-12-20")).toBe(false);
 });
 it("expires both prior periods at Taiwan Monday 05:00; an ordinary daily rollover does not expire the week",()=>{
  const old=farmTaskPeriods(before),next=farmTaskPeriods(after);
  expect(old).toMatchObject({day:"2026-12-20",week:"2026-12-14",nextCutover:after});
  expect(next).toMatchObject({day:"2026-12-21",week:"2026-12-21"});
  expect(hasDailyTaskReward(daily(true,false),next.day)).toBe(false);
  expect(hasWeeklyTaskReward(weekly(),next.week)).toBe(false);
  expect(farmTaskPeriods(after+86_400_000)).toMatchObject({day:"2026-12-22",week:"2026-12-21"});
 });
});
