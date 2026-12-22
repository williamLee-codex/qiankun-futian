// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmHallSceneTour } from "./FarmHallSceneTour";
import { FarmOrdinaryTeamInterior } from "./FarmOrdinaryTeamInterior";
afterEach(cleanup);
it("shows only the ordinary form when the stub capability is true, then submits reviewed name and 88-coin receipt", async () => {
  const source=document.createElement("button");
  const onCreated=vi.fn();
  const api={pending:vi.fn(async()=>null),create:vi.fn(async()=>({
    ok:true as const,charged:88 as const,week:"2026-12-21",teamId:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",message:"隊伍已建立，扣除 88 金幣。"
  }))};
  const hall=(teamCreate:boolean)=><FarmHallSceneTour visit={{entry:"terrace",source}} onReturn={()=>{}}
     interiors={teamCreate?{terrace:()=> <FarmOrdinaryTeamInterior api={api} onCreated={onCreated}/>}:{}}/>;
  const ui=render(hall(false));
  expect(screen.queryByRole("button",{name:"建立隊伍"})).toBeNull();
  expect(api.create).not.toHaveBeenCalled();
  ui.rerender(hall(true));
  fireEvent.click(screen.getByRole("button",{name:"建立隊伍"}));
  const name=await screen.findByRole("textbox",{name:"隊名"});
  fireEvent.change(name,{target:{value:"驗收隊伍"}});
  const create=screen.getByRole("button",{name:"建立隊伍（88 金幣）"});
  fireEvent.click(create);
  expect(await screen.findByText("隊伍已建立，扣除 88 金幣。")).toBeTruthy();
  expect(api.create).toHaveBeenCalledWith("驗收隊伍",1);
  expect(onCreated).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button",{name:/加入|自動|開荒/})).toBeNull();
});