// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FarmRankCandidatePanel } from "./FarmRankCandidatePanel";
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


it("opens the same-origin shared inbox from the protected player Peak result", async () => {
 const api=reads();
 render(<FarmRankCandidatePanel enabled transport={api} sharedInboxHref="/inbox"/>);
 fireEvent.click(screen.getByRole("button",{name:"\u767b\u5cf0"}));
 fireEvent.click(await screen.findByRole("button",{name:"\u6211\u7684\u6392\u884c\u8cc7\u8a0a"}));
 const inbox=screen.getByRole("link",{name:"\u524d\u5f80\u7ad9\u5167\u4fe1\u67e5\u770b\u767b\u5cf0\u734e\u52f5"});
 expect(inbox.getAttribute("href")).toBe("/inbox");
 expect(inbox.getAttribute("target")).toBe("_top");
});
