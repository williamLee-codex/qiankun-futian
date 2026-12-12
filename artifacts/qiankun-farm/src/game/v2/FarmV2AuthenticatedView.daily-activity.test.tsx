// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { FarmV2AuthenticatedView } from "./FarmV2AuthenticatedView";
import { mapServerLands, mapServerWarehouse } from "./farmV2SceneAdapter";
const { scene } = vi.hoisted(() => ({ scene: vi.fn() }));
vi.mock("./useFarmV2Scene", () => ({ useFarmV2Scene: scene }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("opens one combined reward panel and never auto-claims", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener(){}, removeEventListener(){} }));
  const readDailyActivity = vi.fn(async () => ({status:"ready", day:"2026-12-08", points:0, maximum:120,
    tasks:Array.from({length:6},(_,i)=>({id:String(i),label:`測試任務${i+1}`,target:1,progress:0,complete:false})),
    milestones:[{activity:30,reward:"金幣 ×10",eligible:true,claimed:false},{activity:60,reward:"隨機黃階盆栽",eligible:false,claimed:false},{activity:100,reward:"蘊靈砂 ×1",eligible:false,claimed:false}]}));

const readSeedRecoveries=vi.fn(async()=>({purchases:[{requestId:"seed-original",landId:2,packs:10}]}));
const resumeSeedPurchase=vi.fn(async()=>true);
  const claimDailyActivity = vi.fn();
  const claimRecurringTask=vi.fn();
  const readRecurringTasks=vi.fn(async()=>({status:"ready",weeklyKey:"2026-12-07",weeklyClaimOpen:false,hasUnclaimed:false,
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

