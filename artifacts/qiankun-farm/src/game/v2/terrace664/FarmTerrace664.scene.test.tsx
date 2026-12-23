// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {FarmTerrace664} from "./FarmTerrace664";
import type {TerraceTransport} from "./terrace664Transport";

const scope={teamId:"493cf0da-ec31-4e32-b736-531430460113",week:"2026-12-21",layer:1};
const snapshot={status:"ok",snapshot_kind:"native_basic",...scope,cleared_layers:0,buzhou_open:false,slots:Array.from({length:16},(_,slot)=>({slot,row:Math.floor(slot/4),col:slot%4,material:"soil",barrier:120,cleared:false})),layers:Array.from({length:12},(_,i)=>({layer:i+1,cleared:false,remaining:120})),quota:{stamp_remaining:2,assist_remaining:3,remaining:5},marks:4,breaks:0,harmony:0,seats:[{seat:1,role:"captain",active:true,occupant:scope.teamId}]};
const mockTransport=()=>({read:vi.fn(async()=>snapshot),strike:vi.fn(),join:vi.fn(),boards:vi.fn(async()=>({harmony:[],craft:[],breach:[]})),quests:vi.fn(async()=>({treasure_hunt:[],medals:[]})),pendingEvent:vi.fn(async()=>null),event:vi.fn(),pendingTalisman:vi.fn(async()=>null),talismanPanel:vi.fn(async()=>({status:"ok",...scope,bag:{},effects:[]})),pendingGonggong:vi.fn(async()=>null),gonggongPanel:vi.fn(async()=>({status:"ok",...scope,open:false,remaining:0}))}) as unknown as TerraceTransport;
const open=(name:string)=>fireEvent.click(screen.getByRole("tab",{name}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("renders original scene art, keeps all individual panels behind buttons and never mutates on navigation",async()=>{
 const transport=mockTransport();
 vi.stubGlobal("matchMedia",vi.fn(()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()})));
 const view=render(<FarmTerrace664 transport={transport} assetBase="/" manualOnly joinEnabled eventEnabled talismanEnabled gonggongEnabled boardsEnabled breakMedalsEnabled teamApplication={<label>申請隊名<input defaultValue=""/></label>} randomMatchPanel={<div>配隊表單</div>} nameDeedPanel={<div>名契表單</div>} chestPanel={<div>寶箱表單</div>} fruitShop={back=><button onClick={back}>關閉寶閣</button>} treasureDisplay={back=><button onClick={back}>關閉珍藏</button>}/>);
 const painting=()=>view.container.querySelector(".tiangong-scene__art");
 await waitFor(()=>expect(screen.getAllByRole("gridcell")).toHaveLength(16));
 expect(painting()?.getAttribute("src")).toContain("TG-02-D_");
 expect(screen.queryByText("配隊表單")).toBeNull();
 open("隊名申請與建隊");expect(painting()?.getAttribute("src")).toContain("TG-03-D_");
 fireEvent.change(screen.getByLabelText("申請隊名"),{target:{value:"驗收隊"}});
 open("隨機配隊");expect(screen.getByText("配隊表單")).toBeTruthy();
 open("隊名申請與建隊");expect((screen.getByLabelText("申請隊名") as HTMLInputElement).value).toBe("驗收隊");
 open("隊伍管理");expect(painting()?.getAttribute("src")).toContain("TG-04-D_");expect(screen.queryByText(scope.teamId)).toBeNull();
 open("仙緣名契");expect(screen.getByText("名契表單")).toBeTruthy();
 open("天道事件");expect(painting()?.getAttribute("src")).toContain("TG-05-D_");
 open("天工靈符");expect(painting()?.getAttribute("src")).toContain("TG-06-D_");
 open("天工尋寶");await waitFor(()=>expect(painting()?.getAttribute("src")).toContain("TG-07-D_"));
 await waitFor(()=>expect(transport.quests).toHaveBeenCalled());
 open("天工寶箱");expect(painting()?.getAttribute("src")).toContain("TG-08-D_");
 open("三榜");await waitFor(()=>expect(painting()?.getAttribute("src")).toContain("TG-09-D_"));
 open("仙果寶閣");expect(painting()?.getAttribute("src")).toContain("TG-10-D_");fireEvent.click(screen.getByRole("button",{name:"關閉寶閣"}));expect(painting()?.getAttribute("src")).toContain("TG-02-D_");
 open("仙緣珍藏");expect(painting()?.getAttribute("src")).toContain("TG-11-D_");
 open("破障勳章");await waitFor(()=>expect(painting()?.getAttribute("src")).toContain("TG-12-D_"));
 open("規則說明");expect(painting()?.getAttribute("src")).toContain("TG-13-D_");
 expect(transport.strike).not.toHaveBeenCalled();expect(transport.event).not.toHaveBeenCalled();expect(transport.join).not.toHaveBeenCalled();
});
it("unopened map never reads or exposes its actions and mobile uses approved mobile art",()=>{
 vi.stubGlobal("matchMedia",vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()})));
 const transport=mockTransport();const view=render(<FarmTerrace664 transport={transport} assetBase="/" mapEnabled={false} eventEnabled talismanEnabled gonggongEnabled randomMatchPanel={<div>配隊入口</div>}/>);
 expect(screen.getByText("配隊入口")).toBeTruthy();expect(view.container.querySelector(".tiangong-scene__art")?.getAttribute("src")).toContain("TG-03-M_");
 expect(screen.queryByRole("tab",{name:"仙緣梯田"})).toBeNull();expect(screen.queryByRole("grid")).toBeNull();expect(transport.read).not.toHaveBeenCalled();expect(transport.pendingEvent).not.toHaveBeenCalled();
});
