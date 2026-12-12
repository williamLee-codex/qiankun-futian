// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import {FarmSceneInteractionLayer} from "./FarmSceneInteractionLayer";
import {mountainTerraceRegions} from "./farmV2ExpansionEntries";

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const fixture={ownerLabel:"隔離福田",plots:[],busy:false,state:{pots:[],decor:[],activeFormation:null}};
function match(desktop:boolean){
  vi.stubGlobal("matchMedia",()=>({matches:desktop,addEventListener(){},removeEventListener(){}}));
}
it.each([false,true])("three named entrances lead to their own hall (desktop=%s)", desktop=>{
  match(desktop);
  const open=vi.fn();
  render(<FarmSceneInteractionLayer {...fixture} {...{onExpansionOpen:open}}/>);
  const halls=[["天道殿","heaven"],["功德殿","merit"],["靈山","mountain"]] as const;
  for(const [label,id] of halls){
    const entry=screen.getByRole("button",{name:label});
    expect(entry.getAttribute("data-expansion-entry")).toBe(id);
    fireEvent.click(entry);
    expect(open).toHaveBeenLastCalledWith(id,entry);
  }
});
it("visiting another player's cave does not acquire scene links",()=>{
  match(false);
  const open=vi.fn();
  render(<FarmSceneInteractionLayer {...fixture} readOnly startInCave {...{onExpansionOpen:open}}/>);
  expect(screen.queryByRole("button",{name:"天道殿"})).toBeNull();
  expect(screen.queryByRole("button",{name:"功德殿"})).toBeNull();
  expect(screen.queryByRole("button",{name:"靈山"})).toBeNull();
});

import {farmWarmupPaths} from "./FarmBackgroundImageWarmup";
it("does not add hall scenes or the bonus artwork to the exterior warmup queue",()=>{
  const paths={"images/farm/halls/merit-mobile.webp":"a","images/farm/halls/mountain-mobile.webp":"b",
               "images/farm/bonus-board/mobile.webp":"c","images/farm/four-approved/ordinary.webp":"d"};
  expect(farmWarmupPaths(paths,false)).toEqual(["images/farm/four-approved/ordinary.webp"]);
});

it.each([false,true])("puts the mountain at the existing southwest blossoms, left of the distinct terraces (desktop=%s)", desktop=>{
  match(desktop);
  const open=vi.fn();
  const {container}=render(<FarmSceneInteractionLayer {...fixture} onExpansionOpen={open}/>);
  const mountain=screen.getByRole("button",{name:"靈山"}) as HTMLButtonElement;
  const x=parseFloat(mountain.style.left), y=parseFloat(mountain.style.top);
  expect(x).toBeGreaterThanOrEqual(13); expect(x).toBeLessThanOrEqual(20);
  expect(x).toBeLessThan(mountainTerraceRegions[desktop?"desktop":"mobile"].x);
  expect(y).toBeGreaterThanOrEqual(86); expect(y).toBeLessThanOrEqual(94);
  const heaven=screen.getByRole("button",{name:"天道殿"}) as HTMLButtonElement;
  const merit=screen.getByRole("button",{name:"功德殿"}) as HTMLButtonElement;
  expect(heaven.style.top).toBe(desktop?"4.35%":"9.9%");
  expect(merit.style.top).toBe(desktop?"5.1%":"21.25%");
  const terrace=container.querySelector<HTMLImageElement>(".farm-v2-mountain-terrace");
  expect(terrace?.getAttribute("src")).toContain("/mountain-terrace/"+(desktop?"desktop":"mobile")+"-v2.webp");
  expect(terrace?.getAttribute("alt")).toBe("");
  fireEvent.click(mountain);
  expect(open).toHaveBeenCalledWith("mountain",mountain);
});
