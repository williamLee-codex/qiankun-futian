// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import {FarmSceneInteractionLayer} from "./FarmSceneInteractionLayer";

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
