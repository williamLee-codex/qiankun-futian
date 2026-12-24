// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FarmRankCandidatePanel } from "./FarmRankCandidatePanel";
import { FarmMeritDashboard } from "./FarmMeritDashboard";
import type { RankPanelTransport } from "./farmV2RankReadContract";

Object.defineProperty(window,"matchMedia",{writable:true,value:()=>({matches:false,addEventListener(){},removeEventListener(){}})});
afterEach(cleanup);
const reads=()=>{
 const board=vi.fn<RankPanelTransport["board"]>(async (kind,board,cycle)=>({
   kind,board,scale:1,period:{key:cycle??"current",startsAt:"2026-12-01",endsAt:"2026-12-08",settled:!!cycle},
   history:[{key:"prior",startsAt:"2026-11-23",endsAt:"2026-12-01"}],
   slots:[{place:1,minimum:"20000",score:null,mine:false,vacant:true},{place:2,minimum:"18000",score:"19000",mine:true,vacant:false}],
   personal:{place:2,score:"19000",toMinimum:"0",toPrevious:null,toFirst:"1000",remainingSeconds:172800},
 }));
 const peak=vi.fn<RankPanelTransport["peak"]>(async (achievement,after)=>({
  achievement,label:"福田圓滿",entries:[{place:after?"21":"1",mine:!after}],next:after?null:"20",
  mine:{place:"1",earnedAt:"2026-12-12T04:00:00+08:00"},
 }));
 return {board,peak};
};
describe("dark private periodic and permanent panels",()=>{
 it("displays each authoritative minimum, including vacant ranks, across boards, periods and pages",async()=>{
  const api=reads();
  const fixture=api.board.getMockImplementation()!;
  api.board.mockImplementation(async(kind,board,cycle)=>{
   const base=await fixture(kind,board,cycle);
   const scale=board==="total"?1440000:1;
   const minimum=cycle?3000:kind==="season"?5000:board==="harvest"?2000:1000;
   return {...base,scale,slots:Array.from({length:11},(_,i)=>({place:i+1,minimum:String((minimum-i)*scale),score:null,vacant:true,mine:false}))};
  });
  render(<FarmRankCandidatePanel enabled transport={api}/>);
  expect((await screen.findAllByRole("columnheader")).map(x=>x.textContent)).toEqual(["名次","上榜門檻","玩家暱稱","積分","獎勵"]);
  const row=async(n:number,value:string)=>{
   const cells=within((await screen.findByRole("cell",{name:String(n)})).closest<HTMLElement>('[role="row"]')!).getAllByRole("cell");
   expect(cells.map(x=>x.textContent)).toEqual([String(n),value,"懸缺","—","—"]);
  };
  await row(1,"1,000");
  await row(2,"999");
  fireEvent.click(screen.getByRole("button",{name:"下一頁"}));
  await row(11,"990");
  fireEvent.click(screen.getByRole("button",{name:"福田收成榜"}));
  await row(1,"2,000");
  fireEvent.click(screen.getByRole("button",{name:"季榜"}));
  await row(1,"5,000");
  fireEvent.click(screen.getByRole("button",{name:"歷史榜"}));
  expect(screen.queryByRole("cell",{name:"5,000"})).toBeNull();
  fireEvent.change(screen.getByLabelText("結算期間"),{target:{value:"prior"}});
  await row(1,"3,000");
 });

 it("shares the same authority with the merit dashboard on mobile and preserves its page controls",async()=>{
  const api=reads();
  const fixture=api.board.getMockImplementation()!;
  api.board.mockImplementation(async(kind,board,cycle)=>{
   const base=await fixture(kind,board,cycle);
   const minimum=kind==="week"?9000:25000;
   return {...base,slots:Array.from({length:5},(_,i)=>({place:i+1,minimum:String(minimum-i*1000),score:null,vacant:true,mine:false}))};
  });
  vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener(){},removeEventListener(){}}));
  try {
   render(<FarmMeritDashboard rankTransport={api} onClose={()=>{}}/>);
   expect((await screen.findAllByRole("columnheader")).map(x=>x.textContent)).toEqual(["名次","上榜門檻","玩家暱稱","積分","獎勵"]);
   expect(screen.getByRole("cell",{name:"9,000"})).toBeTruthy();
   expect(screen.getByRole("cell",{name:"8,000"})).toBeTruthy();
   fireEvent.click(screen.getByRole("button",{name:"下頁"}));
   expect(screen.getByRole("cell",{name:"5,000"})).toBeTruthy();
   fireEvent.click(screen.getByRole("button",{name:"季榜"}));
   expect(await screen.findByRole("cell",{name:"25,000"})).toBeTruthy();
   expect(api.board).toHaveBeenLastCalledWith("season","merit",null);
   expect(screen.queryByRole("cell",{name:"5,000"})).toBeNull();
  } finally {vi.unstubAllGlobals();}
 });

 it("does not load data when disabled, renders vacancies and personal hints only when enabled",async()=>{
  const api=reads();
  const view=render(<FarmRankCandidatePanel transport={api}/>);
  expect(api.board).not.toHaveBeenCalled();
  view.rerender(<FarmRankCandidatePanel enabled transport={api}/>);
  expect(await screen.findByText("懸缺")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"我的排行資訊"}));
  expect(screen.getByText("我的積分：19,000")).toBeTruthy();
  expect(screen.getByText("距第一名：1,000")).toBeTruthy();
  expect(screen.getByText("距離本期結算：2 天 0 小時")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"返回榜單"}));
  fireEvent.click(screen.getByRole("button",{name:"查看獎勵"}));
  expect(screen.getByRole("complementary",{name:"本期預期獎勵"})).toBeTruthy();
  expect(screen.getByText(/金幣 ×240/)).toBeTruthy();
  expect(screen.queryByRole("button",{name:"領獎"})).toBeNull();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>("button",{name:"勤修榜"}).disabled).toBe(true);
 });
 it("routes season and selected history as read-only choices, with no current countdown after settlement",async()=>{
  const api=reads();
  render(<FarmRankCandidatePanel enabled transport={api}/>);
  await screen.findByText("懸缺");
  fireEvent.click(screen.getByRole("button",{name:"季榜"}));
  fireEvent.click(screen.getByRole("button",{name:"勤修榜"}));
  expect(screen.getByRole("button",{name:"勤修榜"})).toBeTruthy();
  await waitFor(()=>expect(api.board).toHaveBeenLastCalledWith("season","practice",null));
  await screen.findByText("懸缺");
  fireEvent.click(screen.getByRole("button",{name:"歷史榜"}));
  fireEvent.change(screen.getByLabelText("結算期間"),{target:{value:"prior"}});
  await waitFor(()=>expect(api.board).toHaveBeenLastCalledWith("season","practice","prior"));
  await screen.findByText("懸缺");
  fireEvent.click(screen.getByRole("button",{name:"我的排行資訊"}));
  expect(await screen.findByText("已結算")).toBeTruthy();
  expect(screen.queryByText(/距離本期結算/)).toBeNull();
  expect(screen.queryByRole("button",{name:"查看獎勵"})).toBeNull();
 });
 it("keeps the personal permanent position when browsing the next page",async()=>{
  const api=reads();
  render(<FarmRankCandidatePanel enabled transport={api}/>);
  fireEvent.click(screen.getByRole("button",{name:"登峰"}));
  await screen.findByText("我的名次");
  fireEvent.click(screen.getByRole("button",{name:"我的排行資訊"}));
  expect(await screen.findByText("我的永久名次：第 1 名")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"返回榜單"}));
  fireEvent.click(screen.getByRole("button",{name:"下一頁"}));
  await waitFor(()=>expect(api.peak).toHaveBeenLastCalledWith("farm_complete","20"));
  expect(await screen.findByRole("cell",{name:"21"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"我的排行資訊"}));
  expect(screen.getByText("我的永久名次：第 1 名")).toBeTruthy();
 });
});

it("shows the exact 0024 reward bracket without claiming issuance or guessing a name",async()=>{
 const api=reads();
 render(<FarmRankCandidatePanel enabled transport={api}/>);
 fireEvent.click(screen.getByRole("button",{name:"登峰"}));
 expect(await screen.findByRole("cell",{name:"至尊"})).toBeTruthy();
 expect(screen.getByRole("cell",{name:"乾坤豐穰鼎"})).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"第 1 名獎勵"}));
 expect(screen.getByRole("complementary",{name:"登峰名次對應獎勵"})).toBeTruthy();
 expect(screen.getByText("金幣 ×300")).toBeTruthy();
 expect(screen.getByText("水晶 ×5")).toBeTruthy();
 expect(screen.queryByRole("button",{name:"領獎"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"返回榜單"}));
 fireEvent.click(screen.getByRole("button",{name:"下一頁"}));
 expect(await screen.findByRole("cell",{name:"仙君"})).toBeTruthy();
 expect(screen.queryByRole("cell",{name:"乾坤豐穰鼎"})).toBeNull();
});

it("shows only qualified active-period reward previews without relying on player identities",async()=>{
 const api=reads();
 api.board.mockImplementation(async(kind,board,cycle)=>({
  kind,board,scale:1,
  period:{key:cycle??"current",startsAt:"2026-12-01",endsAt:"2026-12-08",settled:!!cycle},
  history:[{key:"prior",startsAt:"2026-11-23",endsAt:"2026-12-01"}],
  slots:[
   {place:1,minimum:"20000",score:null,mine:false,vacant:true},
   {place:2,minimum:"18000",score:"19000",mine:false,vacant:false},
   {place:3,minimum:"16000",score:"15999",mine:false,vacant:false},
  ],
  personal:{place:null,score:null,toMinimum:null,toPrevious:null,toFirst:null,remainingSeconds:null},
 }));
 render(<FarmRankCandidatePanel enabled transport={api}/>);
 const preview=await screen.findByRole("button",{name:"第 2 名預期獎勵"});
 expect(screen.queryByRole("button",{name:"第 1 名預期獎勵"})).toBeNull();
 expect(screen.queryByRole("button",{name:"第 3 名預期獎勵"})).toBeNull();
 fireEvent.click(preview);
 expect(screen.getByRole("complementary",{name:"本期預期獎勵"})).toBeTruthy();
 expect(screen.getByText("第 2 名・預期獎勵")).toBeTruthy();
 expect(screen.getByText(/金幣 ×240/)).toBeTruthy();
 expect(screen.getByText(/以結算結果為準/)).toBeTruthy();
 expect(screen.queryByRole("button",{name:"領獎"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"季榜"}));
 await waitFor(()=>expect(api.board).toHaveBeenLastCalledWith("season","total",null));
 const season=await screen.findByRole("button",{name:"第 2 名預期獎勵"});
 expect(screen.queryByRole("complementary",{name:"本期預期獎勵"})).toBeNull();
 fireEvent.click(season);
 expect(screen.getByText(/金幣 ×640/)).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"歷史榜"}));
 fireEvent.change(screen.getByLabelText("結算期間"),{target:{value:"prior"}});
 await waitFor(()=>expect(api.board).toHaveBeenLastCalledWith("season","total","prior"));
 await screen.findByRole("cell",{name:"19,000"});
 expect(screen.queryByRole("button",{name:/預期獎勵/})).toBeNull();
});

it("uses the current response only to list settled periods, never its ranks or personal standing as history",async()=>{
 const api=reads();
 render(<FarmRankCandidatePanel enabled transport={api}/>);
 expect(await screen.findByRole("cell",{name:"19,000"})).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"歷史榜"}));
 const picker=screen.getByRole("combobox",{name:"結算期間"});
 expect(screen.queryByRole("cell",{name:"19,000"})).toBeNull();
 expect(screen.queryByRole("cell",{name:"我的名次"})).toBeNull();
 expect(screen.getByRole<HTMLButtonElement>("button",{name:"我的排行資訊"}).disabled).toBe(true);
 expect(screen.getByRole("option",{name:/11\/23/})).toBeTruthy();
 fireEvent.change(picker,{target:{value:"prior"}});
 await waitFor(()=>expect(api.board).toHaveBeenLastCalledWith("week","total","prior"));
 expect(await screen.findByRole("cell",{name:"19,000"})).toBeTruthy();
 expect(screen.getByRole<HTMLButtonElement>("button",{name:"我的排行資訊"}).disabled).toBe(false);
});

it.each(["unsettled","wrong-cycle","missing-period","wrong-board","wrong-kind"])(
 "holds back historical ranks and personal metrics when the selected response is %s",async(issue)=>{
 const api=reads();
 const fixture=api.board.getMockImplementation()!;
 api.board.mockImplementation(async(kind,board,cycle)=>{
  const data=await fixture(kind,board,cycle);
  if(cycle===null)return data;
  return {...data,
   kind:issue==="wrong-kind"?"season":kind,
   board:issue==="wrong-board"?"aura":board,
   period:issue==="missing-period"?null:{...data.period!,key:issue==="wrong-cycle"?"other":cycle,settled:issue!=="unsettled"},
  };
 });
 render(<FarmRankCandidatePanel enabled transport={api}/>);
 await screen.findByRole("cell",{name:"19,000"});
 fireEvent.click(screen.getByRole("button",{name:"歷史榜"}));
 fireEvent.change(screen.getByRole("combobox",{name:"結算期間"}),{target:{value:"prior"}});
 await waitFor(()=>expect(api.board).toHaveBeenLastCalledWith("week","total","prior"));
 expect(await screen.findByText("此期尚無可確認的結算結果。")).toBeTruthy();
 expect(screen.queryByRole("cell",{name:"19,000"})).toBeNull();
 const personal=screen.getByRole<HTMLButtonElement>("button",{name:"我的排行資訊"});
 expect(personal.disabled).toBe(true);
 fireEvent.click(personal);
 expect(screen.queryByText(/我的積分/)).toBeNull();
});

it("shows public catalogue with no transport and no fictitious data",()=>{
 const view=render(<FarmRankCandidatePanel enabled/>);
 expect(screen.getByRole("status").textContent).toBe("榜單資料尚未開放");
 expect(screen.getAllByRole("row")).toHaveLength(1);
 expect(screen.getByRole<HTMLButtonElement>("button",{name:"我的排行資訊"}).disabled).toBe(true);
 fireEvent.click(screen.getByRole("button",{name:"季榜"}));
 fireEvent.click(screen.getByRole("button",{name:"勤修榜"}));
 expect(screen.getByRole("table",{name:"勤修榜"})).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"歷史榜"}));
 expect(screen.getByRole("status").textContent).toBe("榜單資料尚未開放");
 expect(screen.queryByRole("combobox")).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"登峰"}));
 for(const track of ["福田圓滿","六植封神","靈韻圓滿","四獸齊聚","三陣歸元","琳琅滿閣","天道圓滿"]){
  fireEvent.click(screen.getByRole("button",{name:track}));
  fireEvent.click(screen.getByRole("button",{name:"查看限定陳設"}));
  const catalogue=screen.getByRole("complementary",{name:"限定陳設圖鑑"});
  expect(catalogue.querySelectorAll("figure")).toHaveLength(3);
  expect(catalogue.querySelectorAll('img[src*="/images/farm/peak-limited/"]')).toHaveLength(3);
  expect(catalogue.textContent).toContain("非排行結果或領取紀錄");
  fireEvent.click(screen.getByRole("button",{name:"返回榜單"}));
 }
 expect(view.queryByText("我的積分", {exact:false})).toBeNull();
});

it("shows the active donation contract and server quote without writing until confirmation",async()=>{
 const state=vi.fn(async()=>({merit:"100",permanentAura:"0",displayAura:0,totalAura:"0",realm:1,month:"2026-12-01",monthCoins:"900",carry:0,mountains:[],realms:[],history:[]}));
 const quote=vi.fn(async(amount:number)=>({amount,eligible:true,wallet:2000,remaining:1500,gain:"500",month:"2026-12-01",coins:"500",carry:0}));
 const donate=vi.fn(async()=>({status:"committed" as const}));
 render(<FarmMeritDashboard transport={{state,quote,donate}} onClose={()=>{}}/>);
 fireEvent.click(screen.getByRole("button",{name:"功德捐獻"}));
 expect(await screen.findByText(/本月已捐獻 900 金幣/)).toBeTruthy();
 expect(screen.getByText(/正式入帳：1 金幣＝1 功德/)).toBeTruthy();
 expect(screen.getByText("當期新增功德")).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"500 金幣"}));
 expect(await screen.findByText(/獲得功德：500/)).toBeTruthy();
 expect(screen.getByText(/扣除金幣：500/)).toBeTruthy();
 expect(screen.getByText(/捐後累計功德：600/)).toBeTruthy();
 expect(screen.getByText(/捐後本月捐獻：1,400/)).toBeTruthy();
 expect(quote).toHaveBeenCalledTimes(1);
 expect(donate).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"取消"}));
 expect(screen.queryByText(/獲得功德：500/)).toBeNull();
 expect(donate).not.toHaveBeenCalled();
});

it("shows authoritative permanent reward ownership and cumulative history before pagination",async()=>{
 const state=vi.fn(async()=>({merit:"600",permanentAura:"500",displayAura:2,totalAura:"600",realm:2,month:"2026-12-01",monthCoins:"600",carry:0,mountains:[],realms:[],medals:[1,2],furnishings:[],history:[
  {id:"second",occurredAt:"2026-12-24T01:00:00Z",species:null,coins:500,merit:500,permanentAura:500,total:"500"},
  {id:"first",occurredAt:"2026-12-24T00:00:00Z",species:null,coins:100,merit:100,permanentAura:100,total:"100"}
 ]}));
 render(<FarmMeritDashboard transport={{state}} onClose={()=>{}}/>);
 fireEvent.click(screen.getByRole("button",{name:"功德明細"}));
 const history=await screen.findByRole("table",{name:"功德明細"});
 const rows=within(history).getAllByRole("row");
 expect(within(rows[1]).getAllByRole("cell").map(x=>x.textContent).slice(2)).toEqual(["500","+500","600"]);
 expect(within(rows[2]).getAllByRole("cell").map(x=>x.textContent).slice(2)).toEqual(["100","+100","100"]);
 fireEvent.click(screen.getByRole("button",{name:"功德境界"}));
 expect(screen.getByText("已達成")).toBeTruthy();
 expect(screen.getByText("目前境界")).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"功德獎勵"}));
 expect(screen.getAllByText("已領取")).toHaveLength(2);
 expect(screen.getByText("未達成")).toBeTruthy();
});

it("reports a pending realm reward only when the authority explicitly returns it",async()=>{
 const state=vi.fn(async()=>({merit:"1000",permanentAura:"1000",displayAura:3,totalAura:"1000",realm:3,month:"2026-12-01",monthCoins:"1000",carry:0,mountains:[],realms:[],medals:[1,2],furnishings:[],realmRewardStatuses:[{level:3,status:"pending" as const}],history:[]}));
 render(<FarmMeritDashboard transport={{state}} onClose={()=>{}}/>);
 fireEvent.click(screen.getByRole("button",{name:"功德獎勵"}));
 expect(await screen.findByText("待領取（站內信）")).toBeTruthy();
 expect(screen.getAllByText("已領取")).toHaveLength(2);
});

it("uses canonical mixed receipts once in merit state, history and quote and refreshes the existing board after donation",async()=>{
 const api=reads();
 const mixed={merit:"1600",permanentAura:"24",displayAura:24,totalAura:"48",realm:3,month:"2026-12-01",monthCoins:"600",carry:0,mountains:[],realms:[],medals:[1,2,3],furnishings:[],history:[
  {id:"mountain:1",occurredAt:"2026-12-24T02:00:00Z",species:4,coins:0,merit:1000,permanentAura:24,total:"1600"},
  {id:"donation:2",occurredAt:"2026-12-24T01:00:00Z",species:null,coins:500,merit:500,permanentAura:0,total:"600"},
  {id:"donation:1",occurredAt:"2026-12-24T00:00:00Z",species:null,coins:100,merit:100,permanentAura:0,total:"100"}
 ]};
 const state=vi.fn(async()=>mixed);
 const quote=vi.fn(async(amount:number)=>({amount,eligible:true,wallet:2000,remaining:1900,gain:"100",month:"2026-12-01",coins:"600",currentMerit:"1600",carry:0}));
 const donate=vi.fn(async()=>({status:"committed" as const}));
 render(<FarmMeritDashboard transport={{state,quote,donate}} rankTransport={api} onClose={()=>{}}/>);
 await waitFor(()=>expect(api.board).toHaveBeenCalledTimes(1));
 fireEvent.click(screen.getByRole("button",{name:"功德明細"}));
 const history=await screen.findByRole("table",{name:"功德明細"});
 const rows=within(history).getAllByRole("row");
 expect(rows).toHaveLength(4);
 expect(within(rows[1]).getAllByRole("cell").map(x=>x.textContent).slice(1)).toEqual(["種植 天樞蔓","0","+1,000","1,600"]);
 expect(within(rows[2]).getAllByRole("cell").map(x=>x.textContent).slice(2)).toEqual(["500","+500","600"]);
 expect(within(rows[3]).getAllByRole("cell").map(x=>x.textContent).slice(2)).toEqual(["100","+100","100"]);
 fireEvent.click(screen.getByRole("button",{name:"功德捐獻"}));
 fireEvent.click(await screen.findByRole("button",{name:"100 金幣"}));
 expect(await screen.findByText(/捐後累計功德：1,700/)).toBeTruthy();
 expect(screen.getByText(/捐後本月捐獻：700/)).toBeTruthy();
 expect(donate).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"確認捐獻 100 金幣"}));
 await waitFor(()=>expect(donate).toHaveBeenCalledOnce());
 await screen.findByText("捐獻完成。");
 fireEvent.click(screen.getByRole("button",{name:"功德榜"}));
 await waitFor(()=>expect(api.board).toHaveBeenCalledTimes(2));
 expect(api.board).toHaveBeenLastCalledWith("week","merit",null);
});
