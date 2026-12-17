// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmHallSceneTour, type FarmTerraceCommerceInteriors } from "./FarmHallSceneTour";

afterEach(cleanup);

function terrace(commerce?:FarmTerraceCommerceInteriors) {
  const source=document.createElement("button");
  const backRef:{current:(()=>void | false)|null}={current:null};
  render(<FarmHallSceneTour visit={{entry:"terrace",source}} onReturn={vi.fn()} backRef={backRef} commerce={commerce}/>);
  return backRef;
}

it("leaves commerce and the terrace closed when neither capability is available",()=>{
  terrace();
  expect(screen.queryByRole("button",{name:"仙果寶閣"})).toBeNull();
  expect(screen.queryByRole("button",{name:"仙緣珍藏"})).toBeNull();
  expect(screen.getByText("仙緣梯田組隊與開荒尚未開放。")).toBeTruthy();
});

it("opens the approved shop independently and keeps Android one-level return",()=>{
  const backRef=terrace({fruitShop:back=><button onClick={back}>關閉仙果寶閣</button>});
  expect(screen.queryByRole("button",{name:"仙緣珍藏"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"仙果寶閣"}));
  expect(screen.getByText("關閉仙果寶閣")).toBeTruthy();
  expect(backRef.current).toBeTypeOf("function");
  const original=backRef.current;
  if(!original)throw Error("Missing interior Back handler");
  expect(original()).toBe(false);
});

it("does not enable the fruit shop when only collection is configured",()=>{
  terrace({treasureDisplay:back=><button onClick={back}>關閉仙緣珍藏</button>});
  expect(screen.queryByRole("button",{name:"仙果寶閣"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"仙緣珍藏"}));
  expect(screen.getByText("關閉仙緣珍藏")).toBeTruthy();
  fireEvent.click(screen.getByText("關閉仙緣珍藏"));
  expect(screen.getByRole("button",{name:"仙緣珍藏"})).toBeTruthy();
});

it("offers the Terrace map only when the server provides its reader, beside existing shops",()=>{
  terrace({
    fruitShop:back=><button onClick={back}>close-fruits</button>,
    treasureDisplay:back=><button onClick={back}>close-treasures</button>,
    grid:back=><button onClick={back}>close-grid</button>,
  });
  expect(screen.getByRole("button",{name:"仙果寶閣"})).toBeTruthy();
  expect(screen.getByRole("button",{name:"仙緣珍藏"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"仙緣梯田"}));
  expect(screen.getByRole("dialog",{name:"仙緣梯田"})).toBeTruthy();
  fireEvent.click(screen.getByText("close-grid"));
  expect(screen.getByRole("button",{name:"仙果寶閣"})).toBeTruthy();
});
