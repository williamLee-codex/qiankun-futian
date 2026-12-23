// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmHallSceneTour } from "./FarmHallSceneTour";
afterEach(cleanup);
const commerce={fruitShop:(back:()=>void)=><button onClick={back}>關閉仙果寶閣</button>,treasureDisplay:(back:()=>void)=><button onClick={back}>關閉仙緣珍藏</button>};
it("keeps approved commerce and existing grid as three independent ordinary-player doors",()=>{
  const source=document.createElement("button");
  render(<FarmHallSceneTour visit={{entry:"terrace",source}} onReturn={vi.fn()} commerce={commerce} interiors={{terrace:back=><button onClick={back}>返回梯田</button>}}/>);
  expect(screen.getByRole("button",{name:"建立隊伍"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"仙果寶閣"}));
  expect(screen.getByRole("dialog",{name:"仙果寶閣"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"關閉仙果寶閣"}));
  fireEvent.click(screen.getByRole("button",{name:"仙緣珍藏"}));
  expect(screen.getByRole("dialog",{name:"仙緣珍藏"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"關閉仙緣珍藏"}));
  fireEvent.click(screen.getByRole("button",{name:"建立隊伍"}));
  expect(screen.getByRole("button",{name:"返回梯田"})).toBeTruthy();
});
it("offers only a specifically enabled commerce door even while the grid is closed",()=>{
  render(<FarmHallSceneTour visit={{entry:"terrace",source:document.createElement("button")}} onReturn={vi.fn()} commerce={{fruitShop:commerce.fruitShop}}/>);
  expect(screen.queryByRole("button",{name:"建立隊伍"})).toBeNull();
  expect(screen.queryByRole("button",{name:"仙緣珍藏"})).toBeNull();
  expect(screen.getByRole("button",{name:"仙果寶閣"})).toBeTruthy();
});
