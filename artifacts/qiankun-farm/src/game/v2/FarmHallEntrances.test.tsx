// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import {FarmHallSceneTour} from "./FarmHallSceneTour";
import {FarmSceneInteractionLayer} from "./FarmSceneInteractionLayer";
import {mountainTerraceRegions} from "./farmV2ExpansionEntries";

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const fixture={ownerLabel:"隔離福田",plots:[],busy:false,state:{pots:[],decor:[],activeFormation:null}};
function match(desktop:boolean){
  vi.stubGlobal("matchMedia",()=>({matches:desktop,addEventListener(){},removeEventListener(){}}));
}
it.each([false,true])("four named entrances lead to their own hall (desktop=%s)", desktop=>{
  match(desktop);
  const open=vi.fn();
  render(<FarmSceneInteractionLayer {...fixture} {...{onExpansionOpen:open}}/>);
  const halls=[["天道殿","heaven"],["功德殿","merit"],["乾元靈境","mountain"],["天工仙境","terrace"]] as const;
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
  expect(screen.queryByRole("button",{name:"乾元靈境"})).toBeNull();
  expect(screen.queryByRole("button",{name:"天工仙境"})).toBeNull();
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
  const mountain=screen.getByRole("button",{name:"乾元靈境"}) as HTMLButtonElement;
  const x=parseFloat(mountain.style.left), y=parseFloat(mountain.style.top);
  expect(x).toBeGreaterThanOrEqual(13); expect(x).toBeLessThanOrEqual(20);
  expect(x).toBeLessThan(mountainTerraceRegions[desktop?"desktop":"mobile"].x);
  expect(y).toBeGreaterThanOrEqual(86); expect(y).toBeLessThanOrEqual(94);
  const heaven=screen.getByRole("button",{name:"天道殿"}) as HTMLButtonElement;
  const merit=screen.getByRole("button",{name:"功德殿"}) as HTMLButtonElement;
  const meritX=parseFloat(merit.style.left), heavenX=parseFloat(heaven.style.left);
  const meritWidth=parseFloat(merit.style.width), heavenWidth=parseFloat(heaven.style.width);
  expect(meritX-meritWidth/2).toBeGreaterThanOrEqual(0);
  expect(meritX+meritWidth/2).toBeLessThan(heavenX-heavenWidth/2);
  expect(Math.abs(parseFloat(merit.style.top)-parseFloat(heaven.style.top))).toBeLessThan(2);
  if (!desktop) {
    const viewport = 320;
    const meritTarget=Math.max(meritWidth*viewport/100,44);
    const heavenTarget=Math.max(heavenWidth*viewport/100,44);
    expect(meritX*viewport/100-meritTarget/2).toBeGreaterThanOrEqual(0);
    expect((heavenX-meritX)*viewport/100).toBeGreaterThan((meritTarget+heavenTarget)/2);
  }
  const terrace=container.querySelector<HTMLImageElement>(".farm-v2-mountain-terrace");
  expect(terrace?.getAttribute("src")).toContain("/mountain-terrace/"+(desktop?"desktop":"mobile")+"-v2.webp");
  expect(terrace?.getAttribute("alt")).toBe("");
  const anchor=mountainTerraceRegions[desktop?"desktop":"mobile"];
  const entrance=screen.getByRole("button",{name:"天工仙境"});
  const tx=parseFloat(entrance.style.left),ty=parseFloat(entrance.style.top);
  expect(tx).toBeGreaterThan(anchor.x);
  expect(tx).toBeLessThan(anchor.x+anchor.w);
  expect(ty).toBeGreaterThan(anchor.y);
  expect(ty).toBeLessThan(anchor.y+anchor.h);
  fireEvent.click(mountain);
  expect(open).toHaveBeenCalledWith("mountain",mountain);
});


it("lets the owner read the terrace status and return without entering unapproved gameplay",()=>{
  const source=document.createElement("button");
  const close=vi.fn();
  render(<FarmHallSceneTour visit={{entry:"terrace",source}} onReturn={close}/>);
  const dialog=screen.getByRole("dialog",{name:"天工仙境"});
  expect(dialog.textContent).toContain("仙緣梯田組隊與開荒尚未開放");
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"返回福田"}));
  expect(close).toHaveBeenCalledOnce();
});

it("explains the mountain planting rules while keeping the spiritual mountain scene title",()=>{
  const source=document.createElement("button");
  render(<FarmHallSceneTour visit={{entry:"mountain",source}} onReturn={()=>{}}/>);
  expect(screen.getByRole("dialog",{name:"靈山"})).toBeTruthy();
  expect(screen.getByText("目前可參觀靈山，種植尚未開放。")).toBeTruthy();
  expect(screen.getByRole("img",{name:"靈山場景"})).toBeTruthy();
});

it.each([["heaven","天道榜冊"],["merit","功德殿功能"],["mountain","靈山六峰"]] as const)(
  "opens the real interior and returns via the exterior for %s", (entry,label)=>{
  const source=document.createElement("button");
  document.body.append(source);
  const leave=vi.fn();
  const visit={entry,source};
  const mount=(close:()=>void)=><section><h2>{label}</h2><button onClick={close}>返回外觀</button></section>;
  render(<FarmHallSceneTour visit={visit} onReturn={leave} interiors={{[entry]:mount}}/>);
  const launch=screen.getByRole("button",{name:label});
  expect(screen.getByRole("img")).toBeTruthy();
  fireEvent.click(launch);
  expect(screen.getByRole("heading",{name:label,level:2})).toBeTruthy();
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"返回外觀"}));
  expect(screen.getByRole("img")).toBeTruthy();
  expect(leave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"返回福田"}));
  expect(leave).toHaveBeenCalledOnce();
  source.remove();
});

it("does not mislabel the closed terrace as an available interior",()=>{
  const source=document.createElement("button");
  render(<FarmHallSceneTour visit={{entry:"terrace",source}} onReturn={()=>{}}
    interiors={{mountain:()=>null,heaven:()=>null,merit:()=>null}}/>);
  expect(screen.queryByRole("button",{name:"天道榜冊"})).toBeNull();
  expect(screen.queryByRole("button",{name:"功德殿功能"})).toBeNull();
  expect(screen.queryByRole("button",{name:"靈山六峰"})).toBeNull();
});

it("opens both commerce doors independently while the public terrace map is withheld",()=>{
  const source=document.createElement("button");
  const panel=(label:string)=>(back:()=>void)=><section><h2>{label}</h2><button onClick={back}>返回外觀</button></section>;
  render(<FarmHallSceneTour visit={{entry:"terrace",source}} onReturn={()=>{}}
    commerce={{fruitShop:panel("仙果寶閣"),treasureDisplay:panel("仙緣珍藏")}}/>);
  expect(screen.queryByRole("button",{name:"仙緣梯田"})).toBeNull();
  for(const label of ["仙果寶閣","仙緣珍藏"]){
    fireEvent.click(screen.getByRole("button",{name:label}));
    expect(screen.getByRole("dialog",{name:label})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"返回外觀"}));
  }
  expect(screen.getByRole("dialog",{name:"天工仙境"})).toBeTruthy();
});
