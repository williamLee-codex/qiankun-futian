// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act,cleanup, fireEvent, render, screen, within,waitFor } from "@testing-library/react";
import { FarmV2AuthenticatedView } from "./FarmV2AuthenticatedView";
import { mapServerLands, mapServerWarehouse } from "./farmV2SceneAdapter";
import {farmTaskPeriods} from "./farmTaskRewardStatus";
const { scene } = vi.hoisted(() => ({ scene: vi.fn() }));
vi.mock("./useFarmV2Scene", () => ({ useFarmV2Scene: scene }));
afterEach(() => { cleanup(); vi.unstubAllGlobals();vi.useRealTimers(); });

it("opens one combined reward panel and never auto-claims", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener(){}, removeEventListener(){} }));
  const readDailyActivity = vi.fn(async () => ({status:"ready", day:farmTaskPeriods().day, points:0, maximum:120,
    tasks:Array.from({length:6},(_,i)=>({id:String(i),label:`測試任務${i+1}`,target:1,progress:0,complete:false})),
    milestones:[{activity:30,reward:"金幣 ×10",eligible:true,claimed:false},{activity:60,reward:"隨機黃階盆栽",eligible:false,claimed:false},{activity:100,reward:"蘊靈砂 ×1",eligible:false,claimed:false}]}));

const readSeedRecoveries=vi.fn(async()=>({purchases:[{requestId:"seed-original",landId:2,packs:10}]}));
const resumeSeedPurchase=vi.fn(async()=>true);
  const claimDailyActivity = vi.fn();
  const claimRecurringTask=vi.fn();
  const readRecurringTasks=vi.fn(async()=>({status:"ready",weeklyKey:farmTaskPeriods().week,weeklyClaimOpen:false,hasUnclaimed:false,
    daily:[],weekly:[{id:"visit",target:10,progress:4,available:true,complete:false,claimed:false,eligible:false,reward:{item:"farm_protection_1h",quantity:8}}]}));
  const warehouse = { seeds:{1:0,2:0,3:0,4:0,5:0,6:0}, crops:{1:0,2:0,3:0,4:0,5:0,6:0} };
  scene.mockReturnValue({ loading:false, busy:false, error:null, pendingWorkshop:[], pendingFriends:[],
    readDailyActivity, claimDailyActivity,readRecurringTasks,claimRecurringTask,readSeedRecoveries,resumeSeedPurchase,
    data:{ warehouse, ...mapServerWarehouse(warehouse), plots:mapServerLands([1,2,3,4,5,6].map(landId=>({
      landId,lifecycle:"EMPTY",accessActive:true,plantedQuantity:0,maturesAt:null,
    }))) } });
  render(<FarmV2AuthenticatedView apiBaseUrl="https://farm.test/api/" launchToken="verified" />);
  const region = screen.getByRole("region",{name:"乾坤福田正式農田"});
  expect(within(region).queryByRole("navigation",{name:"農場操作"})).toBeNull();
  for (const name of ["查核未完成買種子","領取混沌種子（待領 0）","結束遊玩並登出","更新農田"]) {
    expect(within(region).queryByRole("button",{name})).toBeNull();
  }
  expect(readSeedRecoveries).not.toHaveBeenCalled();
  const toolbar = screen.getByLabelText("福田右上角工具");
  await within(toolbar).findByLabelText("有任務獎勵可領取");
  const launcher = within(toolbar).getByRole("button", { name:"福田任務" });
  expect(launcher.getAttribute("aria-haspopup")).toBe("dialog");
  expect(launcher.querySelector("img")?.getAttribute("src")).toMatch(/images\/farm\/reward-tasks-icon\.webp$/);
  expect(launcher.querySelector("img")?.getAttribute("alt")).toBe("");
  expect(launcher.querySelector("svg")).toBeNull();
  expect(launcher.textContent).toBe("福田任務");
  fireEvent.click(launcher);
  const dialog = await screen.findByRole("dialog",{name:"福田任務"});
  await within(dialog).findByText("測試任務6");
  expect(within(within(dialog).getByRole("region",{name:"每日任務"})).getAllByRole("listitem")).toHaveLength(6);
  expect(within(dialog).getByText("三階段活躍獎勵")).toBeTruthy();
  expect(within(dialog).getByRole("region",{name:"每週任務"})).toBeTruthy();
  expect(within(dialog).getByLabelText("完成 4／10")).toBeTruthy();
  expect(within(dialog).queryByRole("tablist")).toBeNull();
  expect(claimRecurringTask).not.toHaveBeenCalled();
  expect(claimDailyActivity).not.toHaveBeenCalled();
  expect(within(dialog).getByRole("button",{name:"開啟好友福田"})).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button",{name:"關閉福田任務"}));
  fireEvent.click(screen.getByRole("button",{name:"福田耕作"}));
  const cultivation=await screen.findByRole("dialog",{name:"福田耕作"});
  expect(within(cultivation).getByRole("button",{name:"領取混沌種子"})).toBeTruthy();
  fireEvent.click(within(cultivation).getByRole("button",{name:"查核未完成買種子"}));
  const recover=await screen.findByRole("dialog",{name:"查核未完成買種子"});
  const retry=await within(recover).findByRole("button",{name:"接續第 2 田原訂單（10 包）"});
  expect(resumeSeedPurchase).not.toHaveBeenCalled();
  fireEvent.click(retry);
  await within(recover).findByText("原買種子交易已接續完成。");
  expect(resumeSeedPurchase).toHaveBeenCalledExactlyOnceWith({requestId:"seed-original",landId:2,packs:10});
});

it("does not count retired daily rows and updates the attached HUD after automatic settlement and the last milestone claim",async()=>{
 vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener(){},removeEventListener(){}}));
 const periods=farmTaskPeriods();
 const makeDay=(eligible:boolean,claimed=false)=>({status:"ready",day:periods.day,points:eligible?40:0,maximum:120,
  tasks:Array.from({length:6},(_,i)=>({id:String(i),label:`測試任務${i+1}`,target:1,progress:0,complete:false})),
  milestones:[{activity:30,reward:"金幣 ×10",eligible,claimed},{activity:60,reward:"隨機黃階盆栽",eligible:false,claimed:false},{activity:100,reward:"蘊靈砂 ×1",eligible:false,claimed:false}]});
 let day=makeDay(false);
 const readDailyActivity=vi.fn(async()=>day);
 const readRecurringTasks=vi.fn(async()=>({status:"ready",dailyKey:periods.day,weeklyKey:periods.week,weeklyClaimOpen:true,hasUnclaimed:true,daily:[{id:"plant",available:true,eligible:true,claimed:false}],weekly:[{id:"feed",available:true,eligible:true,claimed:true,complete:true,target:5,progress:5,reward:{item:"coins",quantity:20}}]}));
 const claimDailyActivity=vi.fn(async()=>{day={...makeDay(true,true),status:"claimed"};return day;});
 const warehouse={seeds:{1:0,2:0,3:0,4:0,5:0,6:0},crops:{1:0,2:0,3:0,4:0,5:0,6:0}};
 const data={warehouse,...mapServerWarehouse(warehouse),plots:mapServerLands([1,2,3,4,5,6].map(landId=>({landId,lifecycle:"EMPTY",accessActive:true,plantedQuantity:0,maturesAt:null})))};
 const refresh=vi.fn(async()=>true);
 const base={loading:false,busy:false,error:null,pendingWorkshop:[],pendingFriends:[],readDailyActivity,readRecurringTasks,claimDailyActivity,claimRecurringTask:vi.fn(),refresh,data};
 scene.mockReturnValue(base);
 const view=render(<FarmV2AuthenticatedView apiBaseUrl="https://farm.test/api/" launchToken="verified"/>);
 await waitFor(()=>expect(readRecurringTasks).toHaveBeenCalledTimes(1));
 expect(screen.queryByLabelText("有任務獎勵可領取")).toBeNull();
 day=makeDay(true);
 scene.mockReturnValue({...base,data:{...data,farmerHarvestNotice:"自動收成已結算"}});
 view.rerender(<FarmV2AuthenticatedView apiBaseUrl="https://farm.test/api/" launchToken="verified"/>);
 expect(await screen.findByLabelText("有任務獎勵可領取")).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"福田任務"}));
 const button=await screen.findByRole("button",{name:"領取 30 活躍獎勵"});
 fireEvent.click(button);
 await waitFor(()=>expect(claimDailyActivity).toHaveBeenCalledExactlyOnceWith(30));
 await waitFor(()=>expect(screen.queryByLabelText("有任務獎勵可領取")).toBeNull());
 expect(await screen.findByRole("button",{name:"30 活躍獎勵已領取"})).toBeTruthy();
});

it("clears yesterday's daily and previous week's reward dots at Monday 05:00 and verifies the new periods",async()=>{
 vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout","setInterval","clearInterval"]});
 vi.setSystemTime(new Date("2026-12-20T20:59:59Z"));
 vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener(){},removeEventListener(){}}));
 const old=farmTaskPeriods();
 const readDailyActivity=vi.fn(async()=>{const {day}=farmTaskPeriods();return {status:"ready",day,points:day===old.day?40:0,maximum:120,tasks:Array.from({length:6},(_,i)=>({id:String(i),label:`任務${i}`,target:1,progress:0,complete:false})),milestones:[{activity:30,reward:"金幣 ×10",eligible:day===old.day,claimed:false},{activity:60,reward:"盆栽",eligible:false,claimed:false},{activity:100,reward:"砂",eligible:false,claimed:false}]};});
 const readRecurringTasks=vi.fn(async()=>{const {day,week}=farmTaskPeriods();return {status:"ready",dailyKey:day,weeklyKey:week,weeklyClaimOpen:true,hasUnclaimed:true,daily:[],weekly:[{id:"feed",available:true,eligible:week===old.week,claimed:false,complete:week===old.week,target:5,progress:week===old.week?5:0,reward:{item:"coins",quantity:20}}]};});
 const warehouse={seeds:{1:0,2:0,3:0,4:0,5:0,6:0},crops:{1:0,2:0,3:0,4:0,5:0,6:0}};
 scene.mockReturnValue({loading:false,busy:false,error:null,pendingWorkshop:[],pendingFriends:[],readDailyActivity,readRecurringTasks,claimDailyActivity:vi.fn(),claimRecurringTask:vi.fn(),data:{warehouse,...mapServerWarehouse(warehouse),plots:mapServerLands([1,2,3,4,5,6].map(landId=>({landId,lifecycle:"EMPTY",accessActive:true,plantedQuantity:0,maturesAt:null})) )}});
 render(<FarmV2AuthenticatedView apiBaseUrl="https://farm.test/api/" launchToken="verified"/>);
 await act(async()=>{await vi.advanceTimersByTimeAsync(0);});
 expect(screen.getByLabelText("有任務獎勵可領取")).toBeTruthy();
 await act(async()=>{await vi.advanceTimersByTimeAsync(1100);});
 expect(screen.queryByLabelText("有任務獎勵可領取")).toBeNull();
 expect(readDailyActivity).toHaveBeenCalledTimes(2);
 expect(readRecurringTasks).toHaveBeenCalledTimes(2);
});

