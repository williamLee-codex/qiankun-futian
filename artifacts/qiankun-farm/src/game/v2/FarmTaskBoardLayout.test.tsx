// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {FarmRewardTasksDialog} from "./FarmRewardTasksDialog";
import {FarmDailyActivityPanel} from "./FarmDailyActivityPanel";
import {FarmRecurringTasksPanel} from "./FarmRecurringTasksPanel";
import type {DailyActivitySnapshot} from "./dailyActivityTypes";
import type {FarmRecurringTaskSnapshot} from "./recurringTaskTypes";
afterEach(cleanup);
it("uses both original task arts and keeps the selected due view and real close action",()=>{
  const close=vi.fn(),friends=vi.fn();
  const {baseElement}=render(<FarmRewardTasksDialog open onOpenChange={close} onCloseAutoFocus={()=>{}} onFriends={friends}><span>內容</span></FarmRewardTasksDialog>);
  const board=screen.getByRole("dialog",{name:"福田任務"});
  expect(baseElement.querySelector("picture.farm-task-board-artwork source")?.getAttribute("srcset")).toContain("/task-dashboard/mobile.webp");
  expect(baseElement.querySelector("picture.farm-task-board-artwork img")?.getAttribute("src")).toContain("/task-dashboard/desktop.webp");
  fireEvent.click(within(board).getByRole("button",{name:"開啟好友福田"}));
  fireEvent.click(within(board).getByRole("button",{name:"關閉福田任務"}));
  expect(friends).toHaveBeenCalledOnce();expect(close).toHaveBeenCalledWith(false);
});
it("uses only six authorized daily task names/progress and does not present a fictitious pot on voucher claim",async()=>{
  const ds:DailyActivitySnapshot={status:"ready",day:"2026-12-13",points:60,maximum:120,
    tasks:Array.from({length:6},(_,i)=>({id:String(i),label:i===0?"查看倉庫":`伺服器任務${i}`,target:1,progress:i<3?1:0,complete:i<3})),
    milestones:[{activity:30,reward:"10 金幣",eligible:true,claimed:true},{activity:60,reward:"隨機黃階盆栽",eligible:true,claimed:false},{activity:100,reward:"蘊靈砂 ×1",eligible:false,claimed:false}]};
  const reload=vi.fn(async()=>ds),claim=vi.fn(async()=>({...ds,status:"claimed",milestones:ds.milestones.map(m=>m.activity===60?{...m,claimed:true}:m)}));
  render(<FarmDailyActivityPanel read={reload} claim={claim} onReward={vi.fn()}/>);
  await screen.findByText("查看倉庫");
  const panel=screen.getByRole("region",{name:"每日任務"});
  expect(panel.querySelectorAll(".farm-task-daily-progress")).toHaveLength(6);
  expect(within(panel).getAllByRole("listitem")).toHaveLength(6);
  fireEvent.click(within(panel).getByRole("button",{name:"領取 60 活躍獎勵"}));
  expect(await screen.findByText(/盆栽券.*乾坤寶囊/)).toBeTruthy();
  expect(claim).toHaveBeenCalledExactlyOnceWith(60);
  fireEvent.click(within(panel).getByRole("button",{name:"重新讀取每日活躍"}));
  expect(reload).toHaveBeenCalledTimes(2);
});
it("reserves the seventh weekly art slot but never invents eligibility or calls claim without a server row",()=>{
  const claim=vi.fn(),z:FarmRecurringTaskSnapshot={status:"ready",dailyKey:"2026-12-13",weeklyKey:"2026-12-07",weeklyClaimOpen:true,hasUnclaimed:false,daily:[],weekly:[
    {id:"visit",target:10,progress:4,complete:false,available:true,eligible:false,claimed:false,reward:{item:"farm_protection_1h",quantity:8}}
  ]};
  render(<FarmRecurringTasksPanel snapshot={z} claim={claim} onSnapshot={vi.fn()} onRefresh={vi.fn()} {...{board:true}}/>);
  const region=screen.getByRole("region",{name:"每週任務"});
  const rows=within(region).getAllByRole("listitem");
  expect(rows).toHaveLength(7);
  const last=rows[6]!;
  expect(within(last).getByText("每週全完成")).toBeTruthy();
  const button=within(last).getByRole("button",{name:"未開放"});
  expect(button).toHaveProperty("disabled",true);
  fireEvent.click(button);expect(claim).not.toHaveBeenCalled();
});

it("keeps daily progress and reconciles a rejected claim without sending it again",async()=>{
  const ds:DailyActivitySnapshot={status:"ready",day:"2026-12-18",points:60,maximum:120,
    tasks:Array.from({length:6},(_,i)=>({id:String(i),label:`每日任務${i}`,target:1,progress:i<3?1:0,complete:i<3})),
    milestones:[{activity:60,reward:"隨機黃階盆栽",eligible:true,claimed:false}]};
  const read=vi.fn(async()=>ds).mockResolvedValueOnce(ds).mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({...ds,milestones:[{...ds.milestones[0]!,claimed:true}]});
  const claim=vi.fn(async()=>{throw new Error("same request result unknown");});
  const reward=vi.fn();
  render(<FarmDailyActivityPanel read={read} claim={claim} onReward={reward}/>);
  fireEvent.click(await screen.findByRole("button",{name:"領取 60 活躍獎勵"}));
  await screen.findByRole("alert");
  expect(screen.getByText("每日任務0")).toBeTruthy();
  expect(screen.getByRole("button",{name:"領取 60 活躍獎勵"})).toHaveProperty("disabled",true);
  fireEvent.click(screen.getByRole("button",{name:"重新讀取每日活躍"}));
  await screen.findByRole("button",{name:"60 活躍獎勵已領取"});
  expect(claim).toHaveBeenCalledOnce();
  expect(reward).not.toHaveBeenCalled();
});
